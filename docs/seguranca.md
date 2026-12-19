# Segurança

Como o Lume protege os dados, contra o quê, e o que fica fora do alcance dele. Para relatar uma
falha, siga o [SECURITY.md](../SECURITY.md).

## Sumário

- [O que está em jogo](#o-que-está-em-jogo)
- [Modelo de ameaças](#modelo-de-ameaças)
- [Proteções](#proteções)
- [Criptografia](#criptografia)
- [Acesso à internet](#acesso-à-internet)
- [Limites conhecidos](#limites-conhecidos)
- [Recomendações para quem usa](#recomendações-para-quem-usa)
- [Checklist para quem contribui](#checklist-para-quem-contribui)

## O que está em jogo

| Ativo | Onde fica | Sensibilidade |
|---|---|---|
| Lançamentos, investimentos, bancos e relatórios | arquivo do cofre (`cofres/<id>.db`) e backups | alta: revela renda, gastos e patrimônio |
| E-mail, nome e foto do dono | arquivo do cofre | média |
| Senha do cofre | só o hash scrypt, no arquivo do cofre | alta |
| Código de recuperação | só o hash, no arquivo do cofre; o código fica com o usuário | alta |
| Senha de app do e-mail | criptografada no arquivo do cofre | alta: permite enviar e-mails pela conta do usuário |
| Sessão | cookie no navegador e memória do servidor | alta enquanto vale |

## Modelo de ameaças

| Ameaça | Exemplo | Protegido? |
|---|---|---|
| Outro site aberto no navegador tenta ler ou gravar no Lume | página maliciosa faz `fetch('http://127.0.0.1:8765/api/…')` | ✅ Host, Origin, cabeçalho `X-App-Request`, cookie `SameSite=Strict`, sem CORS |
| *DNS rebinding* | domínio que passa a apontar para `127.0.0.1` | ✅ só os hosts `lume.localhost`, `127.0.0.1`, `localhost` e `[::1]` |
| Outro app local no mesmo navegador | outro app em `127.0.0.1` recebe o cookie do Lume (cookies valem para o nome, em qualquer porta), deixa um service worker ou um ícone guardado no endereço que o Lume usa depois | ✅ endereço próprio (`lume.localhost`), service worker de outro app desligado, HTML sem confirmação por data, variáveis só com `LUME_` |
| Outro aparelho da rede tenta acessar | celular na mesma rede Wi-Fi | ✅ o servidor escuta só no próprio computador (`127.0.0.1` e `::1`) |
| Alguém tenta adivinhar a senha pela tela | tentativas em sequência | ✅ espera crescente depois de 5 erros |
| Alguém usa o computador destrancado com o Lume aberto | sessão esquecida aberta | ⚠️ a sessão vence em 2 h sem uso (Exportar, o **Fazer backup** de Configurações e o **Exportar CSV** do relatório personalizado conferem a sessão antes de cada arquivo: vencida, a tela tranca e nada sai); **Ocultar valores** ajuda em público |
| Injeção de script pelos dados | nome de lançamento com `<script>` | ✅ React escapa o texto; CSP bloqueia scripts que não sejam do app |
| Injeção de fórmula em planilha | lançamento chamado `=HYPERLINK(...)` exportado para CSV | ✅ células que começam com `=`, `+`, `-`, `@` são neutralizadas |
| Arquivo de backup adulterado | JSON com dados inválidos ou enormes | ✅ validação completa e limites antes de gravar; cópia do cofre antes de trocar |
| Foto com outro conteúdo | texto ou script rotulado como imagem | ✅ o servidor confere o começo do arquivo contra o tipo declarado (JPEG, PNG ou WebP) |
| Configuração de e-mail adulterada | servidor `smtp://…`, com espaço ou porta; envio sem criptografia para outro computador | ✅ só o nome do servidor; sem criptografia, só para o próprio computador |
| Feed RSS malicioso | entidades XML externas | ✅ o leitor de RSS não aceita entidades externas |
| Resposta adulterada de cotação | número infinito ou absurdo | ✅ valores NaN e infinitos são recusados |
| Perda de dados por queda de energia ou erro | desligar no meio de uma gravação | ✅ transações (migrações incluídas), `synchronous=FULL`, arquivos gravados por temporário, backups verificados |
| Quem tem acesso à conta do usuário no sistema | outro usuário com a mesma conta, malware | ❌ fora do escopo; veja [Limites conhecidos](#limites-conhecidos) |

## Proteções

### Servidor local

- Escuta **somente no próprio computador** (`127.0.0.1` e, quando o navegador chega pelo nome,
  `::1`); a porta é configurável, o endereço não.
- O navegador abre `http://lume.localhost:PORTA` (no macOS com o Safari, `http://localhost:PORTA`):
  uma origem só do Lume, para o cookie da sessão, os dados do navegador e as senhas salvas não
  serem divididos com outro app local ([Operação](operacao.md#outros-apps-locais-no-mesmo-navegador)).
- Middleware próprio (`backend/app/api/security.py`, sem dependências):
  - **Host** permitido: `lume.localhost`, `127.0.0.1`, `localhost`, `[::1]`;
  - **escrita** em `/api` exige `X-App-Request: 1`, que outro site não consegue enviar sem CORS
    (e o servidor nunca libera CORS);
  - **Origin**, quando presente, precisa ser o próprio Lume;
  - corpo acima de 256 MB é recusado antes de ser lido.
- Cabeçalhos em todas as respostas: CSP, `X-Content-Type-Options: nosniff`, bloqueio de iframes
  (`frame-ancestors 'none'` e `X-Frame-Options: DENY`), `Referrer-Policy: no-referrer`,
  `Cross-Origin-Opener-Policy` e `Cross-Origin-Resource-Policy` em `same-origin`,
  `Permissions-Policy` sem câmera, microfone e localização, e `Cache-Control: no-store` na API.

### Política de conteúdo (CSP)

```text
default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:;
font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none';
frame-ancestors 'none'; form-action 'self'
```

A interface não carrega nada de fora: fontes, ícones e estilos vão no próprio build. Os testes
no navegador **falham** se aparecer qualquer violação de CSP ou erro no console.

### Contas, senhas e sessões

| Item | Como funciona |
|---|---|
| Senha | 8 a 200 caracteres, normalizada (NFKC, para acentos funcionarem em qualquer teclado) e guardada como hash **scrypt** (N=2¹⁵, r=8, p=1) com sal |
| Entrada | tempo de resposta parecido para e-mail certo ou errado, para não revelar o e-mail do cofre |
| Tentativas | 5 erros livres por cofre em 15 minutos; depois 30 s, 60 s, 120 s… até 5 min. Uma conferência por vez em cada cofre: tentativas disparadas ao mesmo tempo não escapam do limite |
| Sessão | token aleatório de 256 bits num cookie `HttpOnly` e `SameSite=Strict`; 2 h sem uso ou 24 h no máximo; só em memória |
| Trocar senha | encerra as outras sessões do cofre |
| Código de recuperação | 100 bits aleatórios em base32 de Crockford; guardado só como hash; uso único |
| Esqueci a senha sem o código | só pelo terminal, com o app fechado (`redefinir-senha`), o que exige acesso ao computador |
| Ações sensíveis | trocar a senha, trocar o e-mail de acesso, gerar código novo e excluir o cofre pedem a senha atual e entram no mesmo limite de tentativas da entrada (a tela diz quanto esperar). Trocar o e-mail sem mandar a senha é recusado sem contar tentativa |
| E-mail de acesso | caracteres invisíveis (de controle e de formato, como U+200B, e outros, como U+3164 e os seletores de variação) saem ao gravar e ao comparar na entrada |
| Corpo inválido | `422 invalid` com os nomes dos campos, sem devolver o que foi enviado (nem a senha) |
| Código novo na tela | o anterior já deixou de valer; fechar a folha (ou a aba) pergunta antes, para o código não se perder |

### Integridade dos dados

- Toda gravação acontece numa transação, com conferência de revisão: duas janelas não se
  sobrescrevem às cegas.
- As regras de negócio são conferidas no navegador **e** no servidor.
- Chaves estrangeiras e índices únicos no próprio SQLite são a última barreira.
- Backups verificados com `integrity_check` antes de valerem; cópia automática antes de qualquer
  troca de dados em massa.
- Fechar de repente (janela, processo morto, energia) não deixa nada pela metade: transações com
  `synchronous=FULL`, migrações atômicas e arquivos gravados por temporário
  ([Modelo de dados](dados.md#fechar-de-repente)).
- As cópias de trabalho do pacote de backup ficam dentro da pasta de dados (`tmp/`, 700), não no
  temporário do sistema: um pacote interrompido não espalha cópias dos cofres.

## Criptografia

| O quê | Como |
|---|---|
| Chave de dados do cofre | 32 bytes aleatórios, gerados ao criar o cofre |
| Chave embrulhada pela senha | AES-GCM com chave derivada da senha por scrypt (formato `v2`, que guarda os parâmetros) |
| Chave embrulhada pelo código de recuperação | AES-GCM com chave derivada por HKDF-SHA256 (formato `r1`) |
| Senha de app do e-mail | AES-GCM com a chave de dados |
| Biblioteca | [`cryptography`](https://cryptography.io/) (Apache-2.0/BSD) |

A chave de dados só existe na memória do servidor enquanto há uma sessão aberta. Trocar a senha
re-embrulha a mesma chave; redefinir pelo terminal gera uma chave nova (e a senha do e-mail
precisa ser digitada de novo).

## Acesso à internet

A **interface** não acessa nenhum site de terceiros (a CSP impede). Só o **back-end** acessa a
internet, e só nestes endereços (`ALLOWED_PREFIXES` em `backend/app/services/remote.py`):

| Endereço | Para quê |
|---|---|
| `https://economia.awesomeapi.com.br/` | cotações de moedas e criptomoedas |
| `https://api.bcb.gov.br/dados/serie/` | Selic, CDI e IPCA (Banco Central, SGS) |
| `https://www.infomoney.com.br/` | notícias (RSS) |
| `https://www.moneytimes.com.br/` | notícias (RSS) |

Cada busca:

- só segue um redirecionamento se o destino também estiver na lista (e for `https`): um site da
  lista não consegue levar o Lume a outro endereço, à rede local ou ao próprio `127.0.0.1`;
- tem 6 s por etapa (conectar, cada leitura) e **15 s no total**, então um servidor que manda um
  byte de cada vez não segura a busca;
- lê no máximo 3 MB;
- só uma acontece por vez. Enquanto ela corre, quem já tem dado guardado recebe esse na hora.

O botão **Atualizar** (`?refresh=true`) só força uma busca nova quando o pedido vem do próprio app,
com o cabeçalho `X-App-Request`. Outro site consegue fazer o navegador pedir o endereço, mas não
consegue mandar o cabeçalho, e recebe o que já está guardado.

O RSS com `<!DOCTYPE>` ou `<!ENTITY>` em qualquer ponto do arquivo é recusado.

Nenhum dado do usuário vai nessas requisições. Além delas, o Lume só se conecta ao servidor SMTP
que o próprio usuário configurar, e só quando ele manda um e-mail. Não há telemetria, análise de
uso nem verificação de atualização.

## Limites conhecidos

Estas são decisões de projeto da versão 1.0.x, não falhas:

1. **O arquivo do cofre não é criptografado.** A senha protege o acesso **pelo Lume**. Quem tiver
   acesso à conta do usuário no sistema consegue abrir o `.db` com qualquer programa de SQLite.
   Criptografar o arquivo exigiria uma versão especial do SQLite (SQLCipher), mais difícil de
   instalar nos dois sistemas, e uma senha perdida significaria dados perdidos. A proteção
   recomendada é a do próprio sistema: senha na conta e disco criptografado.
2. **Backups têm os mesmos dados do cofre**, sem criptografia. A cópia extra
   (`LUME_BACKUP_EXTRA_DIR`) numa pasta de nuvem fica sujeita à segurança dessa nuvem. O mesmo vale
   para o pacote `.zip` do script de backup: o script e o `LEIA-ME.txt` dele avisam isso.
3. **O servidor não usa HTTPS.** O tráfego não sai do computador (`127.0.0.1`), então não há rede
   para interceptar.
4. **Quem controla o computador controla o Lume.** Malware, um sistema comprometido ou alguém
   com a conta do usuário pode ler arquivos, a memória do servidor e o que é digitado.
5. **`redefinir-senha` pelo terminal** troca a senha sem a anterior. É o caminho de recuperação de
   quem perdeu o código, e só funciona para quem já tem acesso aos arquivos.
6. **Expor o Lume na rede** (proxy reverso, túnel) não é suportado e anula várias proteções.
7. **Trocar a senha não troca a chave do cofre.** A mesma chave é re-embrulhada pela senha nova, e
   as cópias automáticas feitas antes da troca continuam abrindo com a senha (e o código) de antes,
   até saírem pela retenção. Como o arquivo já não é cifrado (item 1), isso pesa só no que a chave
   protege: a senha de app do e-mail. Com a senha antiga e uma cópia anterior à troca, dá para
   chegar à chave e abrir a senha de app guardada. Se a senha antiga vazou, troque também a senha de
   app no provedor de e-mail.
8. **Trocar o e-mail de acesso não encerra as outras sessões.** Trocar a senha encerra.
9. **A espera depois de várias senhas erradas fica na memória do Lume.** Reiniciar o Lume zera a
   contagem. Quem consegue reiniciar o Lume já tem acesso ao computador (item 4).

## Recomendações para quem usa

- Senha forte e diferente para cada cofre; código de recuperação guardado fora do computador.
- Senha na conta do computador e criptografia do disco ligada (BitLocker no Windows, FileVault no
  macOS, LUKS no Linux).
- Backups em local seguro; se usar `LUME_BACKUP_EXTRA_DIR` numa nuvem, ative a verificação em duas
  etapas nessa conta.
- No e-mail de envio, use uma **senha de app**, nunca a senha principal da conta.
- Mantenha o Lume atualizado.

## Checklist para quem contribui

- [ ] Nada novo é carregado de fora pela interface (fontes, imagens, scripts, estilos).
- [ ] Toda chamada nova à internet passa por `remote.py` e está na lista de endereços.
- [ ] Rotas novas que gravam passam pelo middleware (estão em `/api`) e exigem sessão quando
      mexem num cofre.
- [ ] Entradas novas têm limite de tamanho no navegador e no servidor.
- [ ] Nenhum segredo (senha, código, chave) aparece em log, mensagem de erro ou resposta.
- [ ] Texto vindo do usuário nunca vira HTML sem escape, nem célula de planilha sem proteção.
- [ ] Dependência nova tem licença compatível e foi discutida numa issue.
