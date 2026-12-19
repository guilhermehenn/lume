"""Ícones da página provisória (app/web), servida quando o front-end ainda não foi compilado.

São os mesmos do front-end (frontend/public): o .ico para o Safari e quem não lê SVG, e o SVG
para os demais.
"""

import re
import struct
import xml.etree.ElementTree as ET

from app.core.config import PROJECT_ROOT
from app.main import PLACEHOLDER_DIR


def _links() -> list[str]:
    html = (PLACEHOLDER_DIR / "index.html").read_text(encoding="utf-8")
    return re.findall(r'<link rel="icon"[^>]*href="/([^"]+)"', html)


def test_placeholder_links_icons_that_exist():
    # O "?lume" deixa o endereço só do Lume (um ícone guardado de outro app na mesma porta
    # não vale aqui).
    assert _links() == ["favicon.ico?lume", "favicon.svg?lume"]
    for link in _links():
        assert (PLACEHOLDER_DIR / link.split("?", 1)[0]).is_file(), link


def test_frontend_aponta_para_os_icones_com_endereco_do_lume():
    html = (PROJECT_ROOT / "frontend" / "index.html").read_text(encoding="utf-8")
    hrefs = re.findall(r'<link rel="(?:icon|apple-touch-icon)"[^>]*href="/([^"]+)"', html)
    assert hrefs == ["favicon.ico?lume", "favicon.svg?lume", "apple-touch-icon.png?lume"]


def test_favicon_ico_has_three_bitmap_sizes():
    data = (PLACEHOLDER_DIR / "favicon.ico").read_bytes()
    reserved, kind, count = struct.unpack_from("<HHH", data)
    assert (reserved, kind, count) == (0, 1, 3)
    sizes = []
    for i in range(count):
        entry = struct.unpack_from("<BBBBHHII", data, 6 + 16 * i)
        width, height, bpp, size, offset = entry[0], entry[1], entry[5], entry[6], entry[7]
        assert bpp == 32
        assert offset + size <= len(data)
        # BMP (cabeçalho de 40 bytes), que todo leitor de .ico entende; PNG só de 64 px para cima.
        assert struct.unpack_from("<I", data, offset)[0] == 40
        sizes.append(width or 256)
        assert height == width
    assert sizes == [16, 32, 48]


def test_favicon_svg_is_valid_and_ids_do_not_collide():
    text = (PLACEHOLDER_DIR / "favicon.svg").read_text(encoding="utf-8")
    root = ET.fromstring(text)  # noqa: S314 (arquivo do próprio projeto)
    assert root.tag.endswith("svg")
    ids = re.findall(r'\bid="([^"]+)"', text)
    assert ids and all(i.startswith("lume-") for i in ids)


def test_placeholder_icons_match_frontend():
    public = PROJECT_ROOT / "frontend" / "public"
    if not public.is_dir():
        return
    for name in ("favicon.ico", "favicon.svg"):
        assert (PLACEHOLDER_DIR / name).read_bytes() == (public / name).read_bytes(), name


# ---------------------------------------------------------------------------------------------
# Pacote de ícones por sistema (icones/ na raiz do projeto)
# ---------------------------------------------------------------------------------------------

ICONES = PROJECT_ROOT / "icones"
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
MAC_ICONSET = {
    "icon_16x16.png": 16,
    "icon_16x16@2x.png": 32,
    "icon_32x32.png": 32,
    "icon_32x32@2x.png": 64,
    "icon_128x128.png": 128,
    "icon_128x128@2x.png": 256,
    "icon_256x256.png": 256,
    "icon_256x256@2x.png": 512,
    "icon_512x512.png": 512,
    "icon_512x512@2x.png": 1024,
}
MAC_ICNS = {  # tipo do bloco no .icns: tamanho em px
    "icp4": 16,
    "icp5": 32,
    "ic07": 128,
    "ic08": 256,
    "ic09": 512,
    "ic10": 1024,
    "ic11": 32,
    "ic12": 64,
    "ic13": 256,
    "ic14": 512,
}
WIN_SIZES = [16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 256]
LINUX_SIZES = [16, 22, 24, 32, 48, 64, 96, 128, 256, 512]


def _png_rgba(data: bytes) -> tuple[int, int, list[bytes]]:
    """Lê um PNG RGBA de 8 bits (o formato dos ícones): largura, altura e as linhas de pixels."""
    import zlib

    assert data.startswith(PNG_SIGNATURE)
    width, height, depth, color, _c, _f, interlace = struct.unpack(">IIBBBBB", data[16:29])
    assert (depth, color, interlace) == (8, 6, 0)  # RGBA, 8 bits, sem entrelaçamento
    raw, pos = b"", 8
    while pos < len(data):
        length, kind = struct.unpack(">I4s", data[pos : pos + 8])
        if kind == b"IDAT":
            raw += data[pos + 8 : pos + 8 + length]
        pos += 12 + length
    raw = zlib.decompress(raw)
    stride, rows, prev = width * 4, [], bytearray(width * 4)
    for y in range(height):
        kind, line = (
            raw[y * (stride + 1)],
            bytearray(raw[y * (stride + 1) + 1 : (y + 1) * (stride + 1)]),
        )
        for i in range(stride):
            a = line[i - 4] if i >= 4 else 0
            b, c = prev[i], prev[i - 4] if i >= 4 else 0
            if kind == 1:
                line[i] = (line[i] + a) & 0xFF
            elif kind == 2:
                line[i] = (line[i] + b) & 0xFF
            elif kind == 3:
                line[i] = (line[i] + (a + b) // 2) & 0xFF
            elif kind == 4:
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                pred = a if pa <= pb and pa <= pc else b if pb <= pc else c
                line[i] = (line[i] + pred) & 0xFF
        rows.append(bytes(line))
        prev = line
    return width, height, rows


def _alpha(rows: list[bytes], x: int, y: int) -> int:
    return rows[y][x * 4 + 3]


def _check_icon_png(data: bytes, size: int, margin_fraction: float, shadow: bool = False) -> None:
    """Tamanho certo, canto transparente, centro opaco e a folga do sistema em volta (no macOS,
    só com a sombra do sistema, bem fraca)."""
    width, height, rows = _png_rgba(data)
    assert (width, height) == (size, size)
    assert _alpha(rows, 0, 0) == 0  # canto: transparente (cantos arredondados e folga)
    assert _alpha(rows, size // 2, size // 2) == 255  # centro: a esfera
    if size >= 64:
        # Fora do quadrado, na folga do lado esquerdo, no meio da altura: transparente.
        edge = int(size * margin_fraction) - 2
        assert _alpha(rows, max(edge, 0), size // 2) <= (40 if shadow else 0)
        # Logo depois da folga, já dentro do quadrado: opaco.
        inside = int(size * margin_fraction) + 2
        assert _alpha(rows, inside, size // 2) == 255


def test_pacote_de_icones_tem_uma_pasta_por_sistema():
    assert sorted(p.name for p in ICONES.iterdir()) == ["README.md", "linux", "macos", "windows"]
    readme = (ICONES / "README.md").read_text(encoding="utf-8")
    for name in ("Lume.icns", "Lume.iconset", "Lume.ico", "hicolor", "lume-symbolic.svg"):
        assert name in readme, name


def test_macos_iconset_e_icns_na_grade_da_apple():
    iconset = ICONES / "macos" / "Lume.iconset"
    assert sorted(p.name for p in iconset.iterdir()) == sorted(MAC_ICONSET)
    for name, size in MAC_ICONSET.items():
        _check_icon_png((iconset / name).read_bytes(), size, 100 / 1024, shadow=True)

    data = (ICONES / "macos" / "Lume.icns").read_bytes()
    assert data[:4] == b"icns"
    assert struct.unpack(">I", data[4:8])[0] == len(data)
    found, pos = {}, 8
    while pos < len(data):
        kind, length = data[pos : pos + 4].decode(), struct.unpack(">I", data[pos + 4 : pos + 8])[0]
        if kind != "TOC ":
            payload = data[pos + 8 : pos + length]
            assert payload.startswith(PNG_SIGNATURE), kind
            found[kind] = struct.unpack(">II", payload[16:24])
        pos += length
    assert found == {kind: (size, size) for kind, size in MAC_ICNS.items()}


def test_windows_ico_com_os_tamanhos_do_windows_11():
    data = (ICONES / "windows" / "Lume.ico").read_bytes()
    reserved, kind, count = struct.unpack_from("<HHH", data)
    assert (reserved, kind) == (0, 1)
    sizes = []
    for i in range(count):
        width, height, _c, _r, _p, bpp, size, offset = struct.unpack_from(
            "<BBBBHHII", data, 6 + 16 * i
        )
        side = width or 256
        assert (height or 256) == side and bpp == 32
        assert offset + size <= len(data)
        payload = data[offset : offset + size]
        if side <= 48:
            assert struct.unpack_from("<I", payload)[0] == 40  # bitmap, que todo programa lê
        else:
            assert payload.startswith(PNG_SIGNATURE)
            _check_icon_png(payload, side, 2 / 48)
        sizes.append(side)
    assert sizes == WIN_SIZES


def test_linux_tema_hicolor_escalavel_e_simbolico():
    hicolor = ICONES / "linux" / "hicolor"
    expected = {f"{s}x{s}" for s in LINUX_SIZES} | {"scalable", "symbolic"}
    assert {p.name for p in hicolor.iterdir()} == expected
    for size in LINUX_SIZES:
        files = list((hicolor / f"{size}x{size}" / "apps").iterdir())
        assert [f.name for f in files] == ["lume.png"]
        _check_icon_png(files[0].read_bytes(), size, 12 / 128)

    scalable = (hicolor / "scalable" / "apps" / "lume.svg").read_text(encoding="utf-8")
    root = ET.fromstring(scalable)  # noqa: S314 (arquivo do próprio projeto)
    assert root.get("viewBox") == "0 0 128 128"
    ids = re.findall(r'\bid="([^"]+)"', scalable)
    assert ids and all(i.startswith("lume-") for i in ids)

    symbolic = (hicolor / "symbolic" / "apps" / "lume-symbolic.svg").read_text(encoding="utf-8")
    root = ET.fromstring(symbolic)  # noqa: S314
    assert root.get("viewBox") == "0 0 16 16"
    # O GTK recolore só o preenchimento: nada de traço, nem de gradiente, nem de outra cor.
    assert "stroke" not in symbolic and "Gradient" not in symbolic
    assert set(re.findall(r'fill="([^"]+)"', symbolic)) == {"#222222"}
