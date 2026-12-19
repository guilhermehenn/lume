# Ícones do Lume por sistema

O ícone oficial do Lume (esfera e anel sobre o quadrado Noite, do Brand Kit 1.0.1), em um pacote
para cada sistema, no formato e nas regras de cada um. Cada tamanho é desenhado no próprio
tamanho, não reduzido do maior: abaixo de 24 px, o anel sai, porque viraria um traço de menos de
um pixel.

A configuração usa estes arquivos no atalho que ela oferece criar.

| Pasta | Arquivos | Regras do sistema |
|---|---|---|
| `macos/` | `Lume.icns` e `Lume.iconset/` (os 10 PNG, de 16 a 1024 px, com os nomes que o `iconutil` usa) | Grade da Apple: o quadrado ocupa 824 de 1024 px, com cantos contínuos (o formato dos ícones do sistema) e a sombra do sistema |
| `windows/` | `Lume.ico`, com 14 tamanhos: 16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96 e 256 px | Os tamanhos que o Windows 11 usa no menu, na barra de título, na bandeja, na barra de tarefas e no Iniciar, de 100% a 400% de escala. Grade de 48 com 2 px de folga. Até 48 px em bitmap, que qualquer programa lê; acima, em PNG |
| `linux/` | `hicolor/<tamanho>/apps/lume.png` (16, 22, 24, 32, 48, 64, 96, 128, 256 e 512 px), `hicolor/scalable/apps/lume.svg` e `hicolor/symbolic/apps/lume-symbolic.svg` | Tema `hicolor` (padrão freedesktop), que GNOME, KDE, Xfce, Cinnamon e os outros leem. Folga em volta, como nos outros ícones de app, e sem sombra (o sistema desenha a sua). O simbólico tem uma cor só, que o GNOME troca pela do tema |

## Usar à mão

- **macOS:** selecione o arquivo ou a pasta, **Arquivo → Obter Informações** (Cmd+I), clique no
  ícone pequeno do topo e cole (Cmd+V) o `Lume.icns` aberto no Pré-Visualização. Para gerar o
  `.icns` de novo a partir dos PNG: `iconutil -c icns Lume.iconset`.
- **Windows:** clique com o botão direito no atalho, **Propriedades → Alterar ícone** e escolha o
  `Lume.ico`.
- **Linux:** copie a pasta `hicolor` para `~/.local/share/icons/` e use `Icon=lume` no `.desktop`.
