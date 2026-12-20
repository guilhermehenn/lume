# Histórico de versões

Todas as mudanças relevantes do Lume ficam registradas aqui. O formato segue o
[Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/), e as versões seguem o
[Versionamento Semântico](https://semver.org/lang/pt-BR/): MAIOR quando o formato do cofre ou a
API mudam de um jeito incompatível, MENOR para funcionalidades novas, CORREÇÃO para correções.

## [Não lançado]

### Alterado

- Notas das versões na página de Releases com cada parágrafo numa linha só (antes, cada quebra
  de linha do `CHANGELOG.md` aparecia na página).

### Corrigido

- Testes no navegador: o processo dos testes e o navegador agora usam o mesmo fuso. No CI, em UTC,
  das 21h à meia-noite de Brasília os testes já estavam no dia seguinte, e cinco testes de datas
  falhavam ("Em 3 dias" onde o app mostrava, certo, "Em 4 dias").
- Teste de Bancos a 390 px: nome e saldo medidos de uma vez só. Medidos separados, logo depois da
  troca de tamanho, às vezes um saía antes e o outro depois de a lista se mover.

### Segurança

- Zod 4.6.6 (antes 3.25.76): a validação de um backup restaurado podia esgotar a memória com uma
  lista enorme dentro do arquivo (alerta GHSA-mrhx-c7xc-m3w5). Só afetava a restauração de um
  backup escolhido pela pessoa.

## [1.5.14] - 2026-12-19

Formato do cofre: 5.

Primeira versão publicada depois da 1.0.0. Reúne o que veio nas versões 1.0.12 a 1.5.13, que não
saíram separadas: os destaques estão aqui, e o detalhe de cada uma, no `CHANGELOG.md` do
repositório. As correções listadas no fim são as da 1.5.14.

### Destaques desde a 1.0.0

- **Lembretes** (1.1.0): contas a pagar e a receber, de uma vez, todo mês ou parceladas.
  **Pagar** abre o lançamento já preenchido, e o Início mostra as contas chegando.
- **Cartões de crédito** (1.2.0): compras à vista ou em até 48x, faturas pelo dia do fechamento,
  limite e antecipação de parcelas.
- **Transferências e Carteira** (1.3.0): saque, depósito e transferência entre contas, que não
  contam como despesa nem receita, e o dinheiro em espécie com "Conferir o dinheiro".
- **Linux** e scripts novos (1.4.0): configuração, início e **backup** iguais nos três sistemas,
  com modo de diagnóstico, atalho com o ícone do Lume e o endereço próprio `lume.localhost`.
- **Calendário do Lume** (1.5.0) em todos os campos de data, com as datas no formato do idioma do
  Lume. Uma compra no cartão não cai mais numa fatura que fechou antes dela.
- **Revisão de cada tela** (1.4.1 a 1.5.14): Novo, Início, Lançamentos, Cartões, Lembretes,
  Investimentos, Bancos, Categorias, Relatórios, Exportar, Configurações, Minha conta e o menu
  lateral, com correções de dados, de desempenho em cofres grandes, do celular, do teclado e dos
  leitores de tela.

### Atualizar da 1.0.0

1. No Lume, faça um backup em **Configurações → Fazer backup**.
2. Feche o Lume, extraia o `lume-v1.5.14.zip` por cima da pasta do Lume e rode a configuração de
   novo. Os cofres ficam na pasta de dados, fora da pasta do Lume.
3. Na primeira entrada, cada cofre passa para o formato 5, com uma cópia antes (`pre-migration`).
   Depois disso, a 1.0.0 não abre mais esse cofre.

### Alterado

- O ZIP da versão leva só o que o app precisa, com os atalhos de Windows, macOS e Linux, e vem
  com o arquivo `.sha256` e o atestado de procedência do GitHub. O botão Code → Download ZIP e o
  "Source code" das versões trazem o código completo.
- A versão é publicada pelo site (Actions → Release): os testes rodam antes de empacotar, e o ZIP
  é instalado e aberto antes de sair.
- Mantidas as correções feitas na 1.0.0 publicada, que esta linha de versões ainda não tinha: o
  cofre volta a abrir no Windows logo depois de o Lume ser fechado de repente, agora também na
  conferência dos backups e no banco interno (toda abertura de arquivo passa pelo mesmo lugar); um
  aviso de confirmação fechado durante a animação não deixa mais a tela travada; e cotações e
  notícias que falham mostram só o nome da fonte (o detalhe vai para o registro).
- Documentos antigos de revisão saíram de `docs/`.

### Corrigido

- **Entrar em outro cofre pela mesma aba:** depois do aviso "Outra janela abriu um cofre
  diferente", entrar em outro cofre por esta aba dava "Não deu para entrar" até recarregar a
  página. Agora entra.
- **E-mail de acesso:**
  - Um e-mail colado com um caractere invisível (comum ao copiar de sites e mensagens) era aceito,
    e depois ninguém conseguia entrar digitando o que via. Agora esses caracteres saem ao gravar, e
    um cofre que já tinha um deles aceita o e-mail digitado.
  - Com emojis ou letras com acento, a tela e o Lume contavam o tamanho do e-mail de jeitos
    diferentes; agora contam igual.
  - E-mails com ponto no começo, no fim ou dois seguidos ("ana@gmail..com", "ana@gmail.com.")
    eram aceitos; agora são recusados na hora, com o aviso no campo.
  - Com o e-mail trocado em outra janela, salvar só o nome nesta dava "Senha atual incorreta", o
    nome não era salvo e cada vez contava como senha errada. Agora o nome é salvo e o e-mail fica o
    novo.
- **Nome do cofre:** "STRASSE" com um "Straße" já na lista (ou um nome com caractere invisível)
  só era recusado no fim da criação; agora o aviso aparece no primeiro passo. Em hindi, tailandês
  ou com emojis, a tela recusava nomes que o Lume aceita; agora compara como ele.
- **Código de recuperação:**
  - O arquivo .txt saía com a data do dia seguinte à noite no Brasil; agora usa a data do
    computador.
  - Ao criar o cofre e no "Esqueci a senha", recarregar ou fechar a aba com o código na tela não
    perguntava antes (o código só aparece uma vez). Agora pergunta, como em Minha conta.
  - Quando o código aparece, o foco vai para ele, também dentro da folha de Minha conta.
  - Se, com o código na tela, outra aba entrava em outro cofre, "Entrar no cofre" dava "Não deu
    para entrar" para sempre (e o "Guardei" marcava o código do outro cofre). Agora a tela de
    entrada abre na senha do cofre novo, com o aviso.
- **Esqueci a senha:** depois de muitos códigos errados, o leitor de tela agora ouve quanto falta
  esperar, como na tela de entrada, e o foco fica no código. Feito na tela que aparece quando a
  sessão vence, ele descartava o que ainda não tinha sido gravado; agora isso vai para o cofre, como
  ao entrar com a senha. Um código com a letra U (que nunca
  existe) é recusado na hora, sem contar como tentativa.
- **Cofre danificado na lista:** aparecia como "Cofre ilegível" em português em qualquer idioma,
  com "Nenhum lançamento · Ainda não aberto" e uma dica que mandava ver um "LEIA-ME" que não existe
  na pasta. Agora aparece no idioma da tela, sem a contagem, e a dica traz o começo do id para
  restaurar pelo terminal (o que também separa dois arquivos danificados).
- **Restaurar um cofre danificado pelo terminal:** o `restore --cofre` não restaurava nada num
  arquivo danificado (a cópia de segurança de antes falhava). Agora o arquivo é guardado como está
  (`.danificado`, na pasta de backups do cofre) e o backup volta num arquivo novo.
- **Arquivo do cofre que some:** se o arquivo do cofre aberto era apagado ou movido, a tela dizia
  "Sua sessão expirou… nada do que você fez se perdeu". Agora diz que o arquivo não está mais na
  pasta e como voltar a ele.
- **Idioma na tela trancada:** o idioma escolhido na tela que aparece quando a sessão vence ia
  para o cofre (e para as outras abas dele). Agora vale só para a tela de entrada, como ao entrar
  normalmente; o cofre continua no idioma dele.
- **Sair, trocar de cofre e excluir:** o endereço guardava a tela e os filtros do cofre anterior
  (uma busca ficava à vista na barra de endereço, e o próximo cofre abria nela, com "Nada
  encontrado"). Agora volta ao começo. Entrar em outro cofre pela tela trancada (ou depois do
  Voltar do navegador) também abre no Início. Ao excluir, o último e-mail do cofre sai do
  navegador.
- **Configuração pelo ZIP da página de versões:** usa a interface que vem pronta no pacote e pula
  os testes automáticos, que só vêm no código do repositório, sem avisar de falhas que não
  aconteceram.
- **Pasta de dados definida no ambiente (`LUME_DATA_DIR`), no macOS e no Linux:** os scripts de
  configuração, de abertura e de backup passavam ao Lume a pasta padrão no lugar dela. Agora vale a
  pasta definida.
- **`redefinir-senha` pelo terminal:** uma falha fora das regras da senha mostrava o texto interno
  do erro; agora mostra o que fazer, sem nada do que foi digitado.
- **Excluir cofre:**
  - Com alterações ainda não gravadas (o Lume sem responder), o cofre era excluído na hora, e a
    cópia de segurança ficava sem elas. Agora o Lume grava antes; se não conseguir, avisa e não
    exclui.
  - No Windows, excluir logo depois de gravar podia dar erro quando outro programa (como o
    antivírus) lia o arquivo naquele instante: a pessoa saía do cofre, ele continuava na lista e
    sobrava uma cópia na lixeira.
    Agora o Lume espera o arquivo ser solto. Se outro programa o prender por mais tempo, ou se não
    der para guardar a cópia de segurança antes, nada é excluído e dá para tentar de novo.
- **Minha conta:**
  - Depois de salvar o perfil, trocar a senha, salvar, testar ou remover o e-mail de envio e
    renomear o cofre (Enter grava, Esc desiste), o foco ia para o alto da página. Agora fica no
    lugar.
  - Pôr ou tirar a foto não dava aviso nenhum; agora aparece "Foto salva" ou "Foto removida".
  - Um nome digitado enquanto o perfil ainda gravava sumia quando a gravação terminava; agora
    continua no campo, para salvar.
  - O e-mail de teste saía sempre em português; agora sai no idioma do cofre.
  - O servidor de e-mail aceitava ":" ou "1.2.3:" como endereço, e o erro só aparecia no envio.
    Agora só um nome de servidor ou um endereço IPv6 válido.
  - Senha de app com acento, ou o e-mail do dono com acento num servidor que não aceita, davam
    "Não deu para enviar" (ou culpavam a conexão segura). Agora a senha com acento é apontada no
    campo, antes de salvar, e o outro caso diz que o servidor recusou a mensagem.
- **Leitores de tela:** ao sair, trocar de cofre ou excluir, o foco ia para o corpo da página, e o
  aviso ("Você saiu do cofre.") podia não ser lido. Agora o foco vai para o título e o aviso é
  anunciado.
- **Celular:**
  - Na lista de cofres, nomes curtos já apareciam cortados ("Teste 799-3-…"); agora o nome do
    cofre e o do dono usam até duas linhas. O "·" do rodapé não sobra mais no fim da linha.
  - Criar cofre: em telas de 360 px ou menos, os campos Nome e Sobrenome passavam da tela, e os
    botões do rodapé ("Continuar", "Crear bóveda") passavam do cartão.
- **Redefinir a senha pelo terminal:** uma senha recusada mostrava um código interno
  (`weak-password-short`); agora explica o motivo, logo depois da primeira vez que é digitada, e
  diz que nada foi alterado. No fim, avisa que o código de recuperação antigo deixou de valer.
- **Segurança:** uma requisição com campos inválidos recebia de volta o que tinha mandado, até a
  senha. Agora a resposta diz só quais campos estão errados. Pela API, o e-mail de envio aceitava
  um usuário com quebra de linha (e, nos serviços prontos, um usuário que não é e-mail), e o
  servidor "ſmtp.exemplo.com"; agora recusa, como a tela.

## 1.5.13 - 2026-12-15

Formato do cofre: 5.

### Corrigido

- **Arquivos com a sessão vencida:** com a sessão vencida (2 h sem uso, ou o Lume reiniciado), o
  **Fazer backup** de Configurações e o **Exportar CSV** do relatório personalizado ainda baixavam
  os dados. Agora a tela tranca e nada sai até entrar de novo, como em Exportar. Um clique duplo
  em Fazer backup baixava dois arquivos; agora baixa um.
- **Restaurar, dados de exemplo e Apagar tudo:**
  - Os avisos contavam só lançamentos e operações de investimento: um cofre só com lembretes ou
    cartões aparecia como vazio. Agora listam cada tipo que existe.
  - Num cofre só com o banco principal, um saldo inicial ou categorias ajustadas, o aviso do
    exemplo dizia que nada saía, e Apagar tudo não oferecia o backup. Agora os dois avisam.
  - O aviso de restaurar dizia sempre "junto com idioma, tema e moeda", até num backup sem
    configurações, e não citava "Ocultar valores" nem a cópia por e-mail, que também vêm do
    arquivo. Agora cita só as configurações que mudam.
  - Uma configuração que esta versão não conhece (de outra versão ou editada à mão) fazia o Lume
    ignorar todas as do arquivo, até o idioma. Agora só ela fica de fora.
  - Sem espaço no disco para a cópia do cofre, aparecia "Dados apagados" (ou "Backup restaurado")
    junto com um erro genérico, e o "Desfazer" dizia que tudo tinha voltado. Agora o aviso diz que
    faltou a cópia e que nada foi trocado. O "Desfazer" recusado continua à mão para tentar de
    novo, e os dados e as configurações do backup continuam juntos até lá.
  - Os dados de exemplo em inglês ou espanhol traziam a "Carteira"; agora ela vem no idioma do
    cofre (Wallet, Billetera).
- **Cópias do cofre:** com várias trocas no mesmo segundo, a limpeza das cópias antigas apagava as
  mais novas, e "Última cópia" mostrava a primeira. Uma troca recusada (outra janela gravou antes)
  também deixava uma cópia à toa. A linha "Última cópia" de outra janela aberta em Configurações
  agora acompanha a troca.
- **Ocultar valores:**
  - Um aviso que já estava na tela (a conferência da Carteira, um pagamento parcial de lembrete)
    não acompanhava a tecla H. Agora o valor some e volta na hora.
  - Segurar a tecla H fazia os valores piscarem, e o resultado dependia de quanto tempo ela ficava
    apertada. Agora vale uma vez.
  - Duas janelas mudando configurações ao mesmo tempo podiam ficar diferentes do cofre (as duas
    mostrando os valores, com o cofre gravado como ocultos). Agora terminam iguais.
  - Em Relatórios, a taxa de poupança oculta aparecia como "—", que quer dizer "sem receitas";
    agora leva a máscara.
- **Alto contraste do Windows:** as chaves de ligar e desligar (Ocultar valores, banco principal,
  cópias por e-mail e as dos investimentos) sumiam por completo; agora aparecem, ligadas e
  desligadas.
- **Celular:** em Configurações, o idioma e a moeda apareciam cortados ("Português (…", "Dólar
  estadounidens…", sem o símbolo); agora aparecem inteiros.
- **Atalhos de teclado:** a lista em Configurações não mostrava Ctrl/⌘ + Shift + Enter (salvar e
  criar outro); agora mostra.
- **Restaurar um arquivo grande demais:** logo acima do limite, o aviso dizia "tem 256 MB, mais do
  que cabe (256 MB)"; agora diz que passa de 256 MB.
- **Configurações do cofre estragadas:** um valor editado à mão com milhares de níveis impedia o
  cofre de abrir; agora volta ao padrão, como os outros valores estragados.

## 1.5.12 - 2026-12-14

Formato do cofre: 5.

### Corrigido

- **E-mail dos CSVs e do relatório anual:** "Enviar por e-mail" das planilhas simples (CSV), em
  Exportar e nos relatórios personalizados, o do relatório anual e a cópia por e-mail de um CSV
  nunca saíam: o próprio Lume recusava o pedido, e a tela dizia só "Não deu para enviar o e-mail".
  Agora saem como o pacote para o contador e o backup.
- **Sessão vencida em Exportar:** com a sessão vencida (2 h sem uso, ou o Lume reiniciado), Exportar
  ainda baixava o backup e as planilhas. Agora a tela tranca e nada sai até entrar de novo. Sem
  conexão com o Lume, o arquivo continua saindo do que está na tela.
- **Planilha que o Excel dizia estar corrompida:** um caractere raro (U+FFFE ou U+FFFF) colado num
  nome ou numa observação deixava a aba inválida. Agora ele fica de fora da planilha.
- **CNPJ na planilha do contador:** na Posição 31-12, o CNPJ dependia da ordem em que as operações
  foram gravadas (um CNPJ informado em 2027 aparecia na posição de 31/12/2026); agora vale o que
  estava em vigor no fim do ano. Na aba Rendimentos, o rendimento lançado sem o CNPJ leva o da
  posição.
- **Rendimento sem tipo** (de um backup antigo): saía em branco na planilha e no CSV, e como
  "Outro" no relatório anual; agora é "Outro" nos três.
- **Por categoria:** o percentual vai exato para a planilha. Antes, três categorias iguais somavam
  99,99%, e uma de R$ 0,01 aparecia com 0%.
- **Relatório anual:** os quatro números do topo saíam cortados com "…" (a partir de R$ 10 mil no
  celular estreito e de R$ 10 milhões no PDF); agora ficam inteiros. Aberto de um dia para o outro,
  "Gerado em" e o aviso de agendados ficavam no dia anterior. O relatório de um ano sem dados ia
  vazio por e-mail; agora o Lume avisa. No menu, Exportar fica marcado enquanto ele está aberto.
- **E-mail sem a conta configurada:** o botão de e-mail montava o arquivo inteiro (alguns segundos
  num cofre grande) antes de pedir a configuração; agora avisa na hora. A conta configurada em outra
  janela passa a valer sem recarregar. Com o Lume fechado, o aviso mandava conferir a internet e o
  servidor de e-mail; agora diz que o Lume não está respondendo e como abri-lo. Esse aviso, que
  também aparece na tela de entrada, passou a citar o `iniciar-linux.sh`.
- **Ano no endereço:** o ano escolhido em Exportar fica no endereço. F5 e a volta do relatório
  anual mostram o mesmo ano (antes, podiam voltar para outro).
- **Celular em inglês:** a 320 px, o botão de e-mail do pacote para o contador passava da borda do
  cartão.
- **Teclado em Exportar:** depois de baixar a planilha ou o backup pelo teclado (ou de mandar o
  relatório anual por e-mail), o foco ia para o começo da página, e o leitor de tela perdia o lugar;
  agora fica no botão. E um Enter apertado de novo enquanto um arquivo saía, num cofre grande,
  baixava o mesmo arquivo outra vez.

## 1.5.11 - 2026-12-14

Formato do cofre: 5.

### Adicionado

- **Nome e cofre compridos:** no pé do menu e no menu da conta, passar o mouse mostra o nome, o
  e-mail e o cofre inteiros quando terminam em "…".

### Mudado

- **Menu lateral em grupos:** as dez telas, antes numa coluna só, agora ficam em grupos com título:
  Início no alto; **Dia a dia** (Lançamentos, Cartões e Lembretes); **Patrimônio** (Investimentos e
  Bancos); **Análise** (Relatórios e Exportar); e **Ajustes** (Categorias e Configurações). Em
  inglês, Day to day, Assets, Insights e Setup; em espanhol, Día a día, Patrimonio, Análisis e
  Organización. Categorias foi para perto de Configurações. No celular, a gaveta do menu tem os
  mesmos grupos.
- **Menu numa janela baixa:** em notebooks com pouca altura (1366×768 com zoom de 125%, por
  exemplo), a barra lateral inteira rolava, e a conta e o estado do salvamento ficavam fora da tela.
  Agora o botão Novo fica no alto e Ocultar valores, o salvamento e a conta ficam no pé, sempre à
  vista; só a lista de telas rola, com a borda esmaecida do lado em que há mais itens, e a tela
  aberta aparece na lista, também depois de redimensionar a janela, dar zoom ou girar o celular. O
  mesmo vale para a gaveta do celular. Abaixo de 480 px de altura (celular deitado, por exemplo), a
  barra inteira rola, como antes.
- **Menu no alto contraste do Windows:** a tela aberta aparece com as cores de seleção do sistema
  (antes, só o ícone a diferenciava), e os ícones seguem a cor do texto. Com "mais contraste" ligado
  no sistema, os nomes do menu ficam com a cor de texto plena.
- **Leitor de tela no menu:** o título de cada grupo é lido uma vez, como nome da lista; a gaveta do
  celular se chama "Menu", e o botão que a abre diz se ela está aberta.

## 1.5.10 - 2026-12-14

Formato do cofre: 5.

### Corrigido

- **Números da Visão geral cortados:** com cinco cartões lado a lado (telas de 1024 a 1100 px), um
  valor comum como R$ 9.734,56 aparecia cortado, terminando em "…"; no celular de 320 px,
  R$ 19.752,96 virava "R$ 19.75…". Agora o valor aparece sempre inteiro: abaixo de 1280 px os
  cartões ficam três por linha (no celular, dois, ou um com valores muito altos), a partir de
  1280 px cinco quando cabem (com dezenas de milhões, quatro), e a letra só diminui se ainda faltar
  espaço.
- **Nomes de categoria nos relatórios:** em Por categoria, no celular, o nome quebrava no meio da
  palavra ("Transpor/te", "Presente/s e"); em "Onde o dinheiro foi", da Visão geral, ele era cortado
  ("Restaurantes e deliv…", e "Impo…" com valores altos). Agora o nome aparece inteiro, em até duas
  linhas, e o valor desce para a linha de baixo quando não cabe ao lado.
- **Tabelas fora do cartão:** a tabela da Evolução passava do cartão nos notebooks de 1024 a 1100 px
  e na impressão em A4 (a coluna "Investido" ficava de fora) com receitas a partir de uns R$ 8 mil
  por mês; a de Investimentos fazia o mesmo a 1280 px ("Rendimentos" de fora); a do Personalizado,
  em telas de 600 a 660 px e na impressão com valores altos. Agora a tabela aparece quando cabe, pelos
  valores e nomes que ela mostra, e a lista, com cada valor nomeado, quando não cabe. No relatório do
  IR, o nome do ativo quebra entre palavras, e o CNPJ fica numa linha só.
- **Relatório do IR no celular:** o nome do ativo terminava em "…", sem outro lugar com ele inteiro
  (e, ao lado de um valor de milhões, partia no meio da palavra: "Desenvolvime/nto"), e o CNPJ
  partia em duas linhas ("30.680.829/0001-" e "43"). Agora os dois aparecem inteiros, e o valor desce
  para a linha de baixo quando não cabe ao lado.
- **Centro do gráfico de Por categoria:** o total, a partir de R$ 1 milhão, e o nome da categoria
  destacada, em duas linhas, passavam por cima do anel. Agora cabem no centro.
- **Valores negativos em inglês nas tabelas:** o "−" podia ficar sozinho numa linha e o valor na de
  baixo ("−" e "$21,364.20"), parecendo positivo, também na impressão. Agora o valor fica numa linha
  só.
- **Filtros do Personalizado:** no celular de 320 px, as listas e a busca saíam pela direita do
  cartão, e, em espanhol, também a caixa "Agrupar por" com "Pagado a / Recibido de"; entre 1024 e
  1280 px, "Todas as categorias" aparecia cortado. Agora ficam dentro do cartão e com o texto inteiro
  (em quatro colunas só a partir de 1280 px).
- **"Escolher datas" no celular:** o calendário do "Até" ficava fora da tela (até 360 px em português
  e 400 px em espanhol), e a tela rolava de lado. Agora De e Até descem para a linha de baixo quando
  não cabem lado a lado.
- **Relatório aberto excluído em outra aba:** aqui o botão continuava "Salvar alterações" e, ao
  clicar, aparecia "Algo deu errado". Agora o relatório deixa de estar aberto: o botão volta a ser
  "Salvar relatório" e grava um novo com o que está na tela.
- **Virada do mês com Relatórios aberto:** depois da meia-noite de 31/12, "Este mês" continuava em
  dezembro e não contava os lançamentos de janeiro. Agora os períodos rápidos passam para as datas
  do dia; um período com "Escolher datas" fica como estava.

## 1.5.9 - 2026-12-14

Formato do cofre: 5.

### Corrigido

- **Categorias no celular e no notebook:** com um total comum no mês (R$ 1.234,56), o nome da
  categoria quebrava no meio da palavra ("Assinat/uras", "Cuidad/os pessoai/s") e o uso aparecia
  cortado ("2 lança…"), no celular de 320 px e no notebook de 1280 px; com um total muito grande, o
  nome ficava com uma letra por linha. Agora o nome aparece inteiro, em até duas linhas, e o total do
  mês desce para a linha de baixo quando não cabe ao lado. Entre 1280 e 1440 px, a lista fica em duas
  colunas. Um nome comprido que não cabe em duas linhas (antes, até quatro) termina em "…" e aparece
  inteiro com o mouse em cima.
- **"Desfazer" de exclusões de categoria em sequência:** excluir Mercado juntando-a a Lazer, depois
  excluir Lazer juntando-a a Transporte e desfazer a primeira exclusão dizia "Mercado voltou para a
  lista.", mas Mercado voltava vazia e os lançamentos dela ficavam em Transporte. Agora esse
  "Desfazer" avisa que os dados mudaram depois; desfazendo na ordem inversa, as duas voltam com os
  seus lançamentos. Com três exclusões seguidas, desfazer a terceira tirava da tela o aviso da
  primeira (o limite de três avisos contava o que estava saindo); agora as três voltam na ordem
  inversa. Vale também para os outros avisos com "Desfazer".
- **Editar uma categoria com outra aba aberta:** se a outra aba mudava o nome enquanto a edição estava
  aberta aqui, salvar só a cor (ou o ícone) aqui voltava o nome ao de antes. Agora a edição grava só o
  que foi mudado nela.
- **Categoria excluída em outra aba:** com a edição dela aberta, Salvar dizia "Não deu para salvar.
  Confira os campos."; com a pergunta "Excluir…?" aberta, confirmar dizia "Algo deu errado". Agora as
  duas avisam "Não encontrado" e fecham.
- **Tipo da categoria com outra aba aberta:** se a outra aba lançava na categoria enquanto o tipo
  dela estava trocado na edição, o tipo ficava travado no novo e Salvar dizia "Não deu para salvar".
  Agora o tipo volta ao da categoria, e o resto da edição é gravado.
- **Clique duplo em Salvar** na edição de uma categoria gravava duas vezes; agora grava uma.
- **Folha de categoria no celular:** a 320 px, o "Salvar" passava da tela (em espanhol, "Guard…") e
  "Despesa" e "Receita" passavam da borda dos botões do tipo. Agora, no celular estreito, o
  "Excluir" fica só com o ícone e o tipo ocupa a largura toda, embaixo do rótulo.

## 1.5.8 - 2026-12-13

Formato do cofre: 5.

### Corrigido

- **"Desfazer" de exclusões de banco em sequência:** excluir o Itaú juntando-o ao Nubank, depois
  excluir o Nubank juntando-o ao Inter e desfazer a primeira exclusão trazia o Itaú de volta com o
  saldo inicial, que continuava somado no Inter: o saldo total crescia sem aviso. Agora esse
  "Desfazer" avisa que os dados mudaram depois; desfazendo na ordem inversa, os dois voltam.
- **Editar um banco com outra aba aberta:** se a outra aba juntava outro banco a este (o saldo
  inicial somado e o posto de principal vindo junto) enquanto a edição estava aberta, salvar só o
  nome gravava de novo o saldo inicial e o principal de antes: o saldo total mudava e o cofre ficava
  sem banco principal. Agora a edição grava só o que foi mudado nela.
- **Bancos no celular:** com saldos de centenas de milhares, o nome do banco ficava espremido
  ("N…", "Caixa Econô…") e o uso cortado ("2 lan…"); com valores muito grandes, o saldo passava por
  cima do botão "…" e o "Saldo hoje" saía da tela. Agora o nome aparece inteiro, em até duas linhas,
  o saldo desce para a linha de baixo quando falta espaço e o total diminui a letra para caber. Um
  nome que não cabe em duas linhas aparece inteiro ao parar o mouse em cima.
- **Saldo inicial negativo:** o "-" digitado antes dos números se perdia ("-123456" virava
  R$ 1.234,56, positivo), também no teclado do celular; colar um valor negativo copiado do Lume
  ("−R$ 50,00") dava positivo; e, com o valor todo selecionado (Ctrl+A), "-123456" virava
  −R$ 200.001.234,56 em vez de trocar o valor. Agora o valor fica negativo como foi digitado ou
  colado, também no saldo inicial das boas-vindas.
- **Nome de banco com emoji:** o círculo com as iniciais mostrava "�" ("🐷 Porquinho" virava "�P").
  Agora mostra a letra, ou o emoji inteiro quando o nome é só ele.
- **Banco excluído em outra aba:** com a edição dele aberta aqui, a folha ficava e Salvar dizia "Não
  deu para salvar. Confira os campos."; com a pergunta de excluir aberta, confirmar dizia "Algo deu
  errado". Agora as duas avisam "Não encontrado" e fecham.
- **Clique duplo em Salvar** na edição de um banco gravava duas vezes.
- **Código do banco colado:** " 341" virava "34" (e "034" ao sair do campo), e "Banco 033" ficava
  vazio. Agora ficam só os dígitos, até 3.
- **Junção que passaria do valor máximo:** quando o saldo inicial do banco escolhido passaria de
  R$ 99.999.999.999,99, o aviso era "Algo deu errado" e a pergunta fechava. Agora o aviso diz o
  motivo e a pergunta fica aberta para escolher outro banco.
- **"Adicionar a Carteira" com 500 bancos** (em Bancos e na despesa em dinheiro) dizia "Não deu para
  salvar"; agora diz o limite, como a folha de banco.
- **Teclado:** "Limpar busca" (quando nenhum banco aparece) e "Adicionar a Carteira" sumiam com o
  clique, e o foco ia para o começo da página. Agora ele vai para a lista: o primeiro banco ou a
  Carteira nova.

## 1.5.7 - 2026-12-13

Formato do cofre: 5.

### Corrigido

- **Investimentos no notebook:** entre 1024 e 1439 px de largura (um notebook 1366×768 com zoom de
  125% dá 1093), a legenda "Por tipo" espremia o nome de cada tipo ("Aç ões", "CD B…") ou o
  escondia. Agora, nessas larguras, o gráfico e a carteira ficam um embaixo do outro, com a legenda
  ao lado do gráfico.
- **Totais cortados:** com valores na casa do milhão, "Total investido", "Rendimentos" e "Resultado
  em vendas e resgates" passavam da borda do cartão em telas médias, o valor de um tipo na legenda
  encostava no percentual e o total no meio do gráfico passava por cima do anel. Agora a letra
  diminui para o valor caber.
- **Legenda no celular:** num celular estreito (320 a 365 px), o nome do tipo saía cortado ("Fundos
  imobiliári…") e, com valores de milhões, partido no meio da palavra. Agora, quando falta espaço, o
  valor desce para a linha de baixo e o nome aparece inteiro.
- **Filtro de um tipo que acabou:** ao excluir ou resgatar inteira a última posição do tipo escolhido
  no gráfico, o filtro ficava e a carteira dizia "Nenhuma posição em carteira." mesmo com outras
  posições abertas. Agora o filtro sai sozinho.
- **Nome do ativo cortado:** no celular, com valores de dezenas de milhares, a carteira mostrava
  "Fundo Multimer…" e dois Tesouro IPCA+ de vencimentos diferentes ficavam iguais ("Tesouro
  IPCA+ …"). Agora, quando falta espaço, o valor desce para a linha de baixo e o nome aparece
  inteiro. Um nome de até 80 caracteres aparece inteiro ao parar o mouse em cima.
- **Rendimento de FII pelo atalho:** o atalho "Rendimento" de um FII deixava o tipo do rendimento em
  "Selecione" e gravava "Outro" sem avisar; no relatório do IR, ele saía separado dos outros
  rendimentos do FII. Agora já vem como "Rendimento de FII".
- **Fatia destacada cortada:** a fatia destacada, nos gráficos de Investimentos e de Relatórios,
  saía com a borda de fora reta. Agora sai inteira.
- **Posição com muitas operações:** abrir uma posição com milhares de operações (o rendimento lançado
  todo dia, por exemplo) travava a tela por vários segundos. Agora o histórico mostra 50 operações
  por vez, com "Mostrar mais".
- **Gráfico por tipo que não respondia ao mouse:** passar o mouse numa fatia não a destacava, e
  clicar nela não filtrava a carteira, como a legenda faz. Agora as duas coisas funcionam. Em
  Relatórios → Por categoria, passar o mouse numa fatia também passa a destacá-la, e o cursor de
  clique, que prometia uma ação que não existe ali, saiu.
- **Teclado:** o último "Mostrar mais" da carteira e o "×" do filtro de tipo sumiam com o clique, e o
  foco ia para o começo da página. Agora ele vai para a primeira posição que apareceu ou para o tipo
  na legenda.

## 1.5.6 - 2026-12-13

Formato do cofre: 5.

### Corrigido

- **"Desfazer" de um lembrete que mudou depois:** desfazer uma ação antiga (marcar como pago,
  pular, encerrar, reabrir, editar ou pagar) passava por cima do que tinha acontecido depois. Por
  exemplo: marcar a conta de dezembro como paga, pagar a de janeiro pelo Lume e desfazer a primeira
  voltava o vencimento para dezembro, com o pagamento de janeiro já lançado. Agora o "Desfazer" avisa
  "o lembrete mudou depois" e deixa tudo como está; o da ação mais recente continua funcionando.
- **Lembrete excluído em outra aba:** com a edição aberta numa aba e o lembrete excluído na outra,
  "Salvar alterações" criava um lembrete novo. Agora a folha avisa que ele não existe mais e fecha,
  junto com a pergunta que estivesse aberta ("Descartar as alterações?", "Excluir este lembrete?").
  A pergunta também fecha junto na folha de lançamento, quando o lançamento é excluído em outra aba.
- **Pagar um lembrete que mudou em outra aba:** com "Pagar" aberto numa aba e a parcela marcada
  como paga na outra, Salvar lançava "Parcela 5 de 12" com o lembrete já na 6. Agora a folha avisa
  que o lembrete mudou e fecha sem lançar.
- **Clique duplo em Salvar:** clicar duas vezes (ou apertar Enter duas vezes) em Salvar num lembrete
  novo criava dois lembretes iguais. Agora grava um só.
- **Lembretes lento com muitas contas:** com 2 mil lembretes (o máximo do cofre), a tela levava cerca
  de 5 segundos para abrir e para responder a cada ação, e quase 2 segundos na tecla H. Agora cada
  grupo mostra 50 de cada vez, com "Mostrar mais", e a tela abre em menos de 1 segundo.
- **Ocultar valores na folha do lembrete:** a folha ainda mostrava o que já foi pago por partes, o
  total das parcelas que faltam e o valor na mensagem de erro. Agora esses valores ficam ocultos,
  também quando "Ocultar valores" é ligado em outra aba com a folha aberta; o valor que se digita
  continua à vista.
- **Ctrl/⌘ + Enter na folha do lembrete:** o atalho de salvar, listado nas Configurações, não fazia
  nada nessa folha. Agora salva, como na folha de lançamento.
- **Totais cortados no celular:** num celular estreito, "A receber em 30 dias" mostrava
  "R$ 3.200…". Agora o valor diminui para caber, como nos totais do Início e de Lançamentos.
- **Parcela da vez cortada no celular:** numa linha como "Magazine Luiza · Parcela 5 de 12 ·
  faltam 8", o fim (a parcela e quantas faltam) era cortado. Agora o nome é que cede espaço.
- **Botão "Pagar" fora do cartão:** num celular estreito, com um valor na casa dos bilhões, o botão
  saía do cartão e da tela. Agora ele desce para a linha de baixo.
- **"Desfazer" de um pagamento com o lembrete já excluído:** dizia "o lançamento mudou depois", sem
  que ele tivesse mudado. Agora diz que o lembrete mudou.
- **"Desfazer" de uma exclusão no teto:** com 2.000 lembretes, desfazer uma exclusão depois de
  cadastrar outro dizia "o lembrete mudou depois". Agora diz que o cofre chegou ao limite.

## 1.5.5 - 2026-12-12

Formato do cofre: 5.

### Corrigido

- **Compra incompleta depois do "Desfazer" da exclusão do cartão:** se, antes de desfazer, uma
  parcela que tinha virado despesa comum fosse editada ou excluída em Lançamentos, a compra voltava
  sem essa parcela. Cartões contava a parcela que faltava como paga, e editar a compra depois a
  criava de novo, deixando a despesa em dobro. Agora o "Desfazer" traz o cartão e as compras que
  ninguém mexeu; a compra com uma parcela mexida fica em Lançamentos, como está, e o aviso diz
  quantas ficaram.
- **"Já pagas antes" que não deixava salvar:** uma compra à vista de antes do vencimento (ou uma
  compra com todas as parcelas já vencidas) abria com um número de parcelas pagas que o Salvar
  recusava ("Menos que o total de parcelas"), sem a pessoa ter mexido no campo. Agora a compra à
  vista não mostra o campo, e o número sugerido vai no máximo até a penúltima parcela, para que ao
  menos uma vire lançamento.
- **Cartões lento com muitas compras:** com 2 mil compras parceladas num cofre de 100 mil
  lançamentos, a tela levava cerca de 5 segundos para abrir e vários segundos para responder depois
  de cada mudança, e a folha da compra também. O resumo do cartão agora percorre os lançamentos uma
  vez, e não uma vez por compra, e a lista de compras mostra 50 de cada vez, com "Mostrar mais".
- **Cartão excluído em outra aba:** com a edição do cartão aberta numa aba e o cartão excluído na
  outra, "Salvar alterações" cadastrava um cartão novo, vazio (e o "Desfazer" da exclusão deixava de
  funcionar se o nome fosse o mesmo). Agora a folha avisa que o cartão não existe mais e fecha, como
  a da compra.
- **Clique duplo em "Salvar alterações" do cartão:** gravava duas vezes, com dois avisos, e o
  "Desfazer" do primeiro não funcionava mais. Agora grava uma vez só.
- **"Antecipar parcelas" que não antecipava:** a compra que começa numa fatura depois da aberta
  (escolhida na folha ou com data futura) oferecia a opção, e ela respondia "Não há parcelas para
  antecipar". Agora a opção aparece só quando dá para antecipar.
- **Parcela solta sem a pista "· 2/10":** ao excluir o cartão, uma compra com observação comprida
  (perto de 500 caracteres) perdia a pista da parcela na observação, ou ela saía cortada ("· 2/1").
  Agora o corte é na observação, sem partir um emoji ou uma letra acentuada, e a pista fica inteira
  no fim.
- **Valor acima do máximo na compra:** no modo "A parcela", um valor que passava do máximo dizia
  "Digite um valor maior que zero.". Agora diz qual é o valor máximo.
- **"Desfazer" da exclusão do cartão perto dos tetos do cofre:** com 50 cartões ou 20 mil compras, o
  "Desfazer" passava do limite e a gravação era recusada depois. Agora ele avisa o limite na hora.

## 1.5.4 - 2026-12-10

Formato do cofre: 5.

### Corrigido

- **Busca pelo valor copiado da lista em outras moedas:** em Lançamentos, colar o valor como ele
  aparece na lista não achava nada com dólar em português ("−US$ 45,90") nem com real ou dólar em
  espanhol ("−45,90 BRL", "−45,90 US$"). Agora a moeda é ignorada como o sinal, nos três idiomas e
  nas três moedas, também com o código colado ao número ("EUR45,90").
- **Busca por números que não são valores:** buscar "1.2.3" ou uma data como "10.12.2026" trazia
  também lançamentos de R$ 12,30 ou de R$ 10.122.026,00. Agora isso é só busca por texto.
- **Totais apagados demais com filtro de tipo:** com "Despesas" escolhido, o "Entrou" e o
  "Investido" ficavam quase transparentes e difíceis de ler, sobretudo no tema claro. Agora ficam em
  cinza, legíveis, e o total escolhido continua em destaque.
- **Totais grandes cortados:** em janelas entre 1024 e 1280 px (como um notebook 1366×768 com 125%
  de escala), um total grande aparecia como "R$ 299.999.999.9…". Agora a letra diminui para o valor
  caber inteiro, como no Início.
- **Foco perdido em Lançamentos:** "Limpar filtros" e o último "Mostrar mais" somem depois do
  clique, e o foco do teclado ia para o alto da página (o leitor de tela perdia o lugar); num mês
  vazio, ficava no botão "Novo" que aparece no lugar, e um segundo Enter abria uma despesa nova.
  Agora ele vai para o tipo ("Tudo") ou para a primeira linha que apareceu. O mês do meio ("voltar
  para o mês atual") também perdia o foco ao ser usado pelo teclado; agora o foco fica nele.
- **Saldo do dia sumindo:** quando o "Mostrar mais" deixava só uma linha de um dia à vista, o saldo
  daquele dia não aparecia. Agora aparece, sempre do dia inteiro.
- **Mês fora do intervalo no endereço:** um endereço com um mês como "0026-12" mostrava "Dezembro de
  1926" no título e outra lista embaixo. Agora meses fora de 1900–2199 (as datas que o cofre aceita)
  são ignorados, e as setas param em janeiro de 1900 e dezembro de 2199.

## 1.5.3 - 2026-12-09

Formato do cofre: 5.

### Corrigido

- **Foco saindo da folha:** quando uma folha abre outra ("Novo cartão" na compra sem cartão,
  "Lançar no cartão" na despesa), meio segundo depois o foco ia para o botão "Novo" da barra
  lateral: o que se digitava pelo teclado não entrava na folha nova, e uma lista ou o calendário
  abertos nesse meio-tempo fechavam. Agora o foco fica na folha nova.
- **Foco depois do "Desfazer":** usar o "Desfazer" (ou o X) de um aviso com uma folha aberta deixava
  o foco perdido, e o que se digitava não entrava na folha até apertar Tab. Agora o foco volta para
  onde estava.
- **"Continuar editando":** ao voltar do "Descartar?", o foco ia para o primeiro campo da folha, e o
  que se digitava em seguida (na observação, por exemplo) se perdia. Agora ele volta para o campo em
  que a pessoa estava.
- **"Novo cartão" com um cartão já cadastrado:** a folha abria sem o foco no Nome, e o leitor de tela
  não ligava o rótulo "Nome" ao campo (o título do cartão na tela usava o mesmo identificador).

## 1.5.2 - 2026-12-09

Formato do cofre: 5.

### Corrigido

- **Números cortados no Início** em janelas médias, como um notebook 1366×768 com 125% de escala
  no Windows: o resumo do mês mostrava "R$ 5.8…" no lugar de R$ 5.876,01 (em inglês, até com
  janelas largas), e os nomes dos bancos viravam "Nub…" ou "XP Investime…". Agora os valores
  aparecem inteiros em qualquer largura e idioma; um valor muito grande diminui um pouco a letra para
  caber, em vez de ser cortado. O "Saldo hoje" também não passa mais da borda do cartão.
- **Valores piscando negativos:** ao mostrar os valores de novo (depois de "Ocultar valores"), os
  números que sobem contando podiam aparecer por um instante com sinal de menos, e um valor que
  aumentava recuava antes de subir. Valia no Início, em Lançamentos, Bancos, Investimentos e
  Relatórios.
- **Botão "Novo" achatado** na barra lateral em janelas baixas (como 1366×768 com 125%): ficava com
  metade da altura. Agora tem sempre a altura inteira, e a barra rola até "Conta e cofre".

### Mudado

- **Início em janelas com menos de 1440 px:** "Resumo do mês" e "Saldo nos bancos" ficam um
  embaixo do outro, cada um com a largura toda. Quando o resumo tem pouco espaço, "Sobrou" vem em
  cima, e "Entrou" e "Saiu" lado a lado embaixo, como no celular. Nome de banco comprido quebra em
  duas linhas em vez de ser cortado, e os links "Relatórios" e "Ver tudo" não quebram mais.

## 1.5.1 - 2026-12-09

Formato do cofre: 5.

### Corrigido

- **Cofre cheio:** com 200 mil lançamentos (ou 100 mil operações de investimento), um lançamento
  novo aparecia como salvo e, segundos depois, sumia com o aviso "Não deu para salvar a última
  alteração". Agora a folha avisa "O cofre chegou ao limite de 200.000 lançamentos." antes de
  gravar e continua aberta com o que foi digitado. Vale também para pagar um lembrete, conferir a
  carteira e lançar uma compra no cartão (cada parcela conta como um lançamento).
- **Calendário cortado em telas baixas** (como 1366×768 com 125% de escala no Windows): aberto
  numa data da parte de baixo da folha, ele escondia a última semana e o botão "Hoje". Agora a folha
  rola o que falta para ele aparecer inteiro e, se ainda não couber, ele abre ao lado da data.
- **Data colada com espaço antes** (" 08/12/2026", comum ao copiar de um extrato ou de uma
  mensagem) perdia o último dígito e ficava inválida. Agora os espaços das pontas são ignorados.
- **Teclado no tipo do lançamento:** a seta trocava Despesa por Receita e levava o cursor para o
  valor, e a seta seguinte mexia no valor. Agora as setas trocam o tipo e o foco fica nele, como na
  operação do investimento (Aplicação, Resgate, Rendimento) e nos outros seletores do app, em que a
  seta trocava a opção mas o foco ficava na anterior.

### Mudado

- **Forma de pagamento pelo teclado:** é uma parada só do Tab (antes eram seis), e as setas trocam a
  forma, como num grupo de opções. Espaço ou clique na forma escolhida continua desmarcando.

## 1.5.0 - 2026-12-09

Formato do cofre: 5.

### Adicionado

- **Calendário do Lume em todos os campos de data:** lançamento, compra no cartão, transferência,
  investimento e vencimento do título, vencimento do lembrete e De/Até dos relatórios. É igual em
  todos os navegadores e segue o tema do Lume. Hoje aparece em azul, e meses e anos se escolhem
  pelo título. A semana começa no domingo em português e inglês, e na segunda em espanhol. O
  calendário abre pelo ícone do campo ou com **Alt + ↓** (⌥ + ↓ no Mac) e funciona todo pelo
  teclado.
- **Datas digitadas no formato do idioma do Lume**, não no do navegador: dd/mm/aaaa em português e
  espanhol, mm/dd/yyyy em inglês. As barras entram sozinhas, e vale digitar `8/12` (ano de hoje),
  `8/12/26` ou `08122026`. ↑ e ↓ mudam o dia, o mês ou o ano onde está o cursor.

### Alterado

- **Compra no cartão em Lançamentos, na busca e no Início:** a linha da parcela mostra a data da
  compra ("Transporte · Nubank · compra em 07/12"). Assim a compra não parece feita no dia do
  vencimento da fatura, que continua sendo o dia em que ela aparece. No celular, a data da compra
  vai para a linha de baixo e não é cortada.
- **Trocar os dias do cartão** (fechamento ou vencimento) leva as compras com parcelas a vencer
  para a fatura que a data da compra indica pelos dias novos. O aviso diz quantas compras mudaram de
  fatura e tem **Desfazer**.
  - Antes, só o dia do vencimento mudava, no mesmo mês, e trocar só o fechamento não mudava nada.
  - Uma fatura trocada à mão por outra válida continua trocada.
  - Parcelas já vencidas não mudam.
  - Nenhuma parcela a vencer vai para antes de hoje, ou seja, nada passa a contar como pago. Se a
    parcela cairia numa fatura que já venceu, a compra vai para a primeira que ainda não venceu.
- A folha da compra no cartão não oferece mais uma fatura que fechou antes da compra. A fatura
  anterior à sugerida só aparece quando a compra é no dia do fechamento dela (há banco que põe a
  compra desse dia na fatura que fecha).

### Corrigido

- **Compra no cartão em "Hoje" sem ter sido feita hoje.** Uma compra podia ficar numa fatura que
  fechou antes dela e aparecer num dia em que nada foi comprado: uma compra de ontem aparecia em
  "Hoje". Isso acontecia ao escolher à mão a fatura anterior ou ao corrigir os dias do cartão
  depois de lançar a compra.
  - Uma compra gravada assim antes não muda sozinha.
  - Ao abrir a compra, a folha explica por que ela aparece naquele dia e oferece a fatura certa
    ("Usar a fatura de janeiro de 2027"). Salvar sem trocar continua valendo.
  - Em Cartões, a fatura a pagar avisa "1 compra feita depois do fechamento".
- O exemplo dos dias do cartão dizia "até o dia 3" e "do dia 3 em diante" na mesma frase. Agora diz
  "Compras feitas antes do dia 3…".
- Tocar em "Ontem" já marcado na folha da compra trocava a fatura escolhida à mão.
- Com o app aberto na virada do dia, "Hoje" demorava até meio minuto para virar "Ontem". Agora vira
  na meia-noite.
- Numa folha aberta antes da meia-noite, os atalhos **Hoje** e **Ontem** gravavam o dia anterior.
  Agora valem o dia da hora do clique.
- Num Windows ou navegador em inglês, a data aparecia com o mês primeiro (12/08/2026) mesmo com o
  Lume em português. Agora segue sempre o idioma do Lume.
- Um lembrete "Uma vez" com o vencimento digitado pela metade era salvo sem data. Agora a folha
  avisa, como faz com uma data que não existe (31/02).
- Nos relatórios, digitar uma data no período (De/Até) levava a outra ponta para um ano errado no
  meio da digitação.
- O "×" da busca, a caixa "Guardei o código em lugar seguro" e as caixas das listas de várias
  escolhas agora são as do Lume, legíveis nos dois temas. Esc com texto na busca limpa a busca.
- Listas e menus que abrem para cima crescem do lado certo, e rolar uma lista até o fim não rola
  mais a folha de trás.
- No Edge, o campo de senha mostrava dois "olhos". Agora mostra só o do Lume.
- Depois de trocar o vencimento do cartão, Cartões podia mostrar como a pagar, e contar no limite,
  uma parcela que já tinha vencido no dia antigo. Agora a parcela paga fica numa fatura paga, separada
  da que ainda vai vencer no mesmo mês.
- Na compra no cartão e na transferência, salvar com a data inválida levava o foco ao atalho "Hoje",
  e o leitor de tela não lia o erro. Agora o foco vai para a data.

## 1.4.1 - 2026-12-08

Formato do cofre: 5.

### Corrigido

- **Quantidade de um investimento:** com 1.500 cotas, entrar no campo e acrescentar um dígito
  transformava o número em 1,5 (o campo relia "1.500" como decimal), também ao editar uma
  operação gravada. Agora o número aparece sem o separador de milhar enquanto é editado, e
  "1.500" escrito ou colado como o Lume mostra é mil e quinhentos ("1,500" em inglês); "0.5" e
  "1.5" continuam decimais. Um clique no campo põe o cursor no fim do número.
- **Pagar um lembrete com Ctrl/⌘ + Shift + Enter:** a folha continuava aberta ligada ao lembrete,
  e o lançamento seguinte pagava também a parcela seguinte; numa conta única, aparecia "Não
  encontrado". Agora o atalho salva e fecha, como o botão Salvar.
- **Ctrl/⌘ + Shift + Enter com o foco numa lista** (Categoria, Banco, Tipo de investimento)
  salvava e fechava a folha, em vez de deixá-la pronta para o próximo lançamento.
- **Trocar o tipo de investimento:** as taxas e o CNPJ preenchidos num tipo continuavam valendo
  depois da troca para um tipo sem esses campos. As taxas entravam no valor (no Tesouro e no
  ouro), e um CNPJ inválido ou taxas maiores que o valor travavam o Salvar sem mostrar o motivo.
  Agora só conta o que o tipo escolhido mostra.
- Uma quantidade de 1 quatrilhão ou mais aparecia como salva e depois sumia, porque o cofre não a
  aceita. Agora o campo não deixa passar desse número, e o backup com uma quantidade assim é
  recusado ao abrir, com o mesmo teto do cofre.
- Com **Ocultar valores**, a folha de lançamento mostrava quanto havia em carteira (quantidade e
  custo), a conta da quantidade pelo preço e o que faltava pagar de um lembrete. Agora esses
  valores ficam ocultos; o valor que se digita continua à vista.
- No resgate, a conta da quantidade pelo preço dizia "+ taxas", mas desconta as taxas. O texto
  agora diz "− taxas".
- Ao trocar para Rendimento, ou para um tipo sem quantidade e preço, o valor que tinha vindo da
  quantidade pelo preço ficava, e a conta aparecia com esses campos escondidos. Agora o valor que
  veio da conta sai junto; o valor digitado à mão fica.
- Um valor acima de R$ 99.999.999.999,99 vindo da quantidade pelo preço dava o erro "Digite um
  valor maior que zero.". Agora o erro diz qual é o máximo e sai quando a conta muda.
- Um nome feito só de caracteres que o servidor considera espaço (como U+0085) aparecia como
  salvo e depois sumia. Agora o Lume apara os mesmos caracteres que o servidor.
- O código do ativo em maiúsculas podia aparecer maior do que era gravado ("ß" vira "SS").
  Agora o que aparece é o que fica.
- Leitores de tela: o erro de cada campo e o aviso de data no futuro passam a ser lidos junto com
  o campo, como nas outras folhas.
- **Windows:** `iniciar-windows.bat` com uma palavra solta (`xpto`) ou uma porta inválida
  (`-Porta abc`) parava com um erro do PowerShell. Agora diz "Opção desconhecida", mostra a ajuda e
  sai com o código 2, como os outros scripts.
- Para quem desenvolve: `npm run typecheck` parava no TypeScript 6 com o erro TS2882 na importação
  do CSS, e um teste no navegador podia ler o cofre antes de os dados de exemplo serem gravados
  numa máquina carregada.

## 1.4.0 - 2026-12-08

### Adicionado

- **Linux:** `configurar-linux.sh` e `iniciar-linux.sh` (Ubuntu, Debian, Fedora, Arch, openSUSE e
  outras de 64 bits, inclusive no WSL). Instala o que faltar pelo gerenciador da distribuição (com
  `sudo` e confirmação), o uv pelo instalador oficial e o Node.js LTS do nodejs.org, conferido por
  SHA-256 e instalado na pasta do usuário. A pasta de dados é `~/.local/share/Lume/`.
- **Configuração com cara nova, igual nos três sistemas:** menu de modos (completa, rápida, só o
  projeto e **diagnóstico**, que só confere e não muda nada), a lista do que vai acontecer antes de
  começar, as perguntas todas no começo, etapas numeradas com barra de progresso, um indicador com
  o tempo enquanto cada comando roda (a saída vai para o log), um resumo com a versão de cada
  componente e uma caixa final com o próximo passo. Quando algo falha, a caixa de erro mostra as
  últimas linhas do comando e o que fazer.
- **Atalho do Lume**, se você quiser: na Área de Trabalho (Windows), na Mesa (macOS) ou no menu de
  aplicativos (Linux), com o ícone do Lume.
- **Pacote de ícones por sistema** (`icones/`), com o ícone oficial no formato e nas regras de
  cada um, cada tamanho desenhado no próprio tamanho: `macos/` (`Lume.icns` e `Lume.iconset`, na
  grade da Apple, com cantos contínuos e a sombra do sistema), `windows/` (`Lume.ico` com os 14
  tamanhos que o Windows 11 usa, de 16 a 256 px) e `linux/` (tema `hicolor` de 16 a 512 px, o SVG
  escalável e o simbólico do GNOME). No Linux, a configuração instala o ícone no tema do usuário;
  no Windows, o atalho deixa de usar o favicon de 48 px e fica nítido em qualquer escala.
- **Abrir o app com cara nova, no mesmo padrão:** a janela confere o ambiente (uv, configuração,
  interface e bibliotecas, sem abrir o Python), instala sozinha as bibliotecas novas depois de uma
  atualização, mostra o backup do dia, a caixa **Lume aberto** (endereço, pasta de dados e como
  encerrar) e os **Registros** da sessão, com hora e símbolo; as mensagens internas do servidor,
  em inglês, ficam só no arquivo. Ao fechar, avisa que encerrou. Quando algo impede a abertura, uma
  caixa vermelha diz o porquê e o que fazer.
- **Script de backup** (`backup-windows.bat`, `backup-macos.command`, `backup-linux.sh`), no mesmo
  padrão, com três modos: **Backup agora** (uma cópia verificada de cada cofre e do banco interno),
  **Pacote** (o mesmo, mais um `.zip` para pendrive, HD externo ou nuvem, conferido inteiro depois
  de gravado: o zip, o SHA-256 de cada banco e a integridade de cada um, com um `LEIA-ME.txt` de
  como restaurar) e **Verificar** (a integridade e a idade dos backups que existem, sem mudar nada).
  Pode rodar com o Lume aberto e ser agendado (`--sim`, `--destino`).
- Comandos novos no terminal: `app.cli backup --todos`, `app.cli pacote --destino PASTA` e
  `app.cli verificar-backups`.
- Opções novas para abrir: `--sem-navegador`, `--porta N`, `--detalhes`, `--sem-cor` e `--ajuda`
  (no Windows, `-SemNavegador`, `-Porta N`...). As antigas (`--dev`, `--no-browser`, `--port`)
  continuam valendo.
- Opções novas: `--modo`/`-Modo`, `--rapida`, `--diagnostico`, `--atalho`, `--sem-atalho`,
  `--detalhes` e `--sem-cor` (no Windows, com hífen único). As antigas continuam valendo.
- [Requisitos](docs/requisitos.md): o que o Lume precisa em cada sistema e o que a configuração
  verifica, instala e muda no computador. [Scripts de terminal](docs/scripts.md): o padrão visual e
  de interação, com as bibliotecas `scripts/lib/ui.sh` e `scripts/lib/ui.ps1`, para os próximos
  scripts seguirem.
- CI: os scripts de configuração e de backup rodam de verdade, do zero, em Ubuntu, macOS e Windows.
- **Endereço só do Lume no navegador: http://lume.localhost:8765.** Com `127.0.0.1`, o Lume dividia
  com outros apps locais o que o navegador guarda por endereço: um aparecia com o ícone do outro, a
  página do outro abria no lugar do Lume quando os dois usavam a mesma porta, o navegador oferecia
  a senha errada. Chrome, Edge, Brave, Opera, Vivaldi, Arc e Firefox abrem `lume.localhost`
  sozinhos; no macOS com o Safari como navegador padrão (o Safari não abre `.localhost`), o Lume
  abre em `http://localhost:8765`. Os favoritos em `127.0.0.1` continuam abrindo. Opção
  `LUME_BROWSER_HOST` para escolher. Detalhes em
  [Operação](docs/operacao.md#outros-apps-locais-no-mesmo-navegador).
- **Fechar de repente não quebra nada.** Fechar a janela do terminal, matar o processo ou a energia
  cair no meio de qualquer gravação deixa os dados como na última gravação confirmada, e a
  abertura seguinte segue normalmente. Testes novos matam um processo de verdade no meio de cada
  gravação (migrações, criação de cofre, backup, cópia extra e pacote) e conferem o resultado.
  Detalhes em [Modelo de dados](docs/dados.md#fechar-de-repente).

### Alterado

- A configuração funciona sem terminal (CI, saída num arquivo), sem cores (`NO_COLOR`) e em
  terminais sem UTF-8, com símbolos próprios para o console clássico do Windows.
- A configuração compila a interface ao lado (`frontend/dist.novo`) e só troca pela atual no fim,
  já completa. Fechada no meio, a interface em uso continua inteira; fechada bem na troca, o
  iniciar (e o próprio app) usa a anterior, guardada até o fim.
- O banco interno (`lume.db`) grava com `synchronous=FULL`, como os cofres: uma gravação confirmada
  sobrevive a uma queda de energia.
- Backups e pacotes vão para o disco (`fsync`) antes de ganhar o nome final.
- No macOS e no Linux, fechar a janela do terminal (ou um `kill`) encerra o app como o Ctrl+C: o
  que está em andamento termina (até 10 s) antes de sair.
- A abertura apaga as sobras de gravações interrompidas (`.partial`, `.tmp`, pastas de trabalho)
  com mais de uma hora.
- Biblioteca dos scripts: `ui_write_file` (bash) e `Write-UiFile` (PowerShell) gravam um arquivo
  de uma vez, e o padrão dos scripts passa a exigir isso para tudo o que eles gravam.
- O `configurar-windows.bat` não pausa no fim quando roda na automação (variável `CI`) ou com `-Sim`.
- Um teste automático que falha não interrompe mais a configuração: vira aviso, e ela termina com
  a caixa amarela. O atalho é criado assim que o app pode abrir, antes dos testes.
- No Windows, o atalho da Área de Trabalho abre o Lume direto pelo PowerShell: o Ctrl+C não
  pergunta mais "Deseja finalizar o arquivo em lotes?", e, se algo der errado, a janela espera um
  Enter antes de fechar.

- **Variáveis com o prefixo `LUME_`** (`LUME_PORT`, `LUME_DATA_DIR`…) no `.env.example`, nos
  documentos e nas mensagens. Um `.env` antigo, com `APP_`, continua valendo. No ambiente do sistema,
  só `LUME_` vale: `APP_PORT` ou `APP_NAME` de outro programa não mudam mais a porta nem a pasta de
  dados do Lume.
- O servidor escuta também no `::1` quando o navegador chega pelo nome (os navegadores tentam o
  IPv6 primeiro), e a porta só serve se estiver livre nos dois: outro programa no `::1` da mesma
  porta não recebe mais o Lume no lugar dele. A porta fica reservada desde a escolha até o servidor
  abrir.

### Corrigido

- **Windows:** `iniciar-windows.bat` não abria o Lume: o `iniciar-windows.ps1` começava com dois
  BOMs, e o PowerShell lia o segundo como texto. O `#Requires` virava um comando desconhecido, o
  `param()` deixava de ser o bloco de parâmetros e o script parava em "The variable '$Ajuda'
  cannot be retrieved". Agora o arquivo tem um BOM só, e os testes conferem que nenhum script tem
  BOM sobrando e que o PowerShell reconhece o bloco de parâmetros.
- Um service worker deixado por outro app local no endereço do Lume (por ter usado a mesma porta)
  respondia no lugar dele, com as telas e o ícone do outro app. Agora o servidor o troca por um que
  se desliga e recarrega a aba, e a interface apaga qualquer service worker do seu endereço.
- Uma página de outro app guardada pelo navegador no mesmo endereço podia ser confirmada pelo Lume
  ("não mudou", pela data) e aparecer no lugar dele. Agora páginas e ícones são sempre conferidos
  com o servidor, só pela etiqueta do Lume, e os ícones têm um endereço que só o Lume usa
  (`/favicon.svg?lume`).
- Uma atualização do banco interno (`lume.db`) interrompida no meio deixava parte das tabelas
  criadas, e a abertura seguinte parava em "table users already exists". Agora a atualização
  inteira é uma transação: ou entra toda, ou nada entra.
- A cópia extra dos backups (`APP_BACKUP_EXTRA_DIR`) era gravada direto com o nome final: uma
  cópia interrompida (pendrive arrancado, app fechado) parecia um backup bom. Agora passa por
  `.partial`, como a principal.
- O pacote de backup montava as cópias dos cofres no temporário do sistema, onde ficavam se o
  processo morresse no meio. Agora elas ficam na pasta de dados (`tmp/`, protegida como o resto)
  e são apagadas na vez seguinte, com o `.zip.partial` que tiver sobrado.
- O `.env` criado na primeira abertura, o perfil do shell (`~/.profile`, `~/.zprofile`) e os
  atalhos do macOS e do Linux eram gravados aos poucos: fechar a janela bem nessa hora deixava o
  arquivo pela metade. Agora são trocados de uma vez. Um perfil que é link simbólico (gerenciador
  de dotfiles) continua link.
- A mensagem de erro de configuração mandava corrigir o `.env` "da pasta backend"; ele fica na
  pasta do projeto.
- Com cofres na pasta de dados e sem o banco interno (apagado à mão, por exemplo), a abertura
  dizia "Pasta de dados nova, pronta para o primeiro cofre".

### Segurança

- O cookie da sessão (`lume_session`) era enviado a qualquer servidor em `127.0.0.1`, em qualquer
  porta (cookies não separam por porta), inclusive a outros apps locais. Com o endereço próprio,
  ele fica só em `lume.localhost` (ou `localhost`, no Safari).

## 1.3.0 - 2026-12-07

### Adicionado

- **Transferências:** saque (banco → Carteira), depósito (Carteira → banco) e transferência entre
  contas, pelo **Novo → Transferência**, pelo botão **Transferir** em Bancos ou pelo menu de cada
  banco. Não contam como despesa nem receita: mudam o saldo de cada banco e o total fica igual. Em
  Lançamentos aparecem sem sinal (com o sinal do banco, quando a lista é filtrada por um) e ficam
  fora dos totais. Editar e excluir com Desfazer.
- **Carteira:** os cofres novos já vêm com a Carteira (dinheiro em espécie, com o nome no idioma do
  cofre); nos antigos, Bancos oferece criar. Ela fica sempre à vista, com Sacar dinheiro, Depositar
  num banco e **Conferir o dinheiro**: a diferença entre o contado e o saldo vira "Gasto sem anotar"
  ou "Dinheiro sem anotar", com Desfazer.
- Numa despesa, **Dinheiro** e a Carteira andam juntos (escolher um escolhe o outro).
- Transferências no backup, nos dados de exemplo, em "Apagar tudo", no resumo do cofre, na junção de
  bancos e numa aba própria do pacote para o contador.

### Alterado

- Formato do cofre 5: a tabela `transfers` é criada sozinha ao entrar no cofre (com uma cópia
  antes). Backups antigos continuam restaurando.

## 1.2.0 - 2026-12-07

### Adicionado

- **Cartões:** cada cartão de crédito com o banco que paga a fatura, os dias de fechamento e de
  vencimento e, se quiser, o limite. **Compra no cartão** à vista ou em até 48x: o Lume escolhe a
  fatura pelo dia do fechamento (dá para trocar), divide o valor com os centavos na primeira
  parcela e mostra a prévia ("10x de R$ 100,00, de fev/2027 a nov/2027") e o limite que sobra.
  Cada parcela vira uma despesa no crédito na data de vencimento da fatura, então saldo, previsto,
  relatórios e exportação já contam as parcelas.
- Tela **Cartões** com a fatura a pagar, o limite disponível, quanto falta pagar em parcelas, as
  faturas (fechada, aberta, próximas e anteriores, com o que entra em cada uma) e as compras
  parceladas com "Parcela 3 de 10 · faltam 8". Antecipar parcelas, editar e excluir compras e
  excluir o cartão, tudo com Desfazer.
- Compras antigas: as parcelas que já venceram antes de usar o Lume não viram lançamento.
- Em Lançamentos, a parcela mostra o cartão e "3/10" e abre a compra. Numa despesa no crédito,
  **Lançar no cartão** leva o que foi digitado para a folha de compra no cartão.
- Cartões nos dados de exemplo, no backup, em "Apagar tudo", no resumo do cofre e na exclusão de
  bancos e categorias (o cartão e as compras vão junto para o escolhido).

### Alterado

- Formato do cofre 4: as tabelas `cards` e `purchases` e as colunas `purchase_id` e `installment`
  em `transactions` são criadas sozinhas ao entrar no cofre (com uma cópia antes). Backups antigos
  continuam restaurando.

### Corrigido

- Abrir um banco ou uma categoria logo depois de salvar outro (antes do fim da animação) fazia a
  folha nova fechar sozinha.

## 1.1.0 - 2026-12-07

### Adicionado

- **Lembretes:** contas a pagar e a receber, inclusive as informais (o dinheiro emprestado a um
  amigo, sem data). Uma vez, todo mês ou parcelado, com "parcela 5 de 12 · faltam 8" e o total que
  falta. **Pagar** (ou **Receber**) abre o lançamento já preenchido; ao salvar, o lançamento e o
  lembrete mudam juntos e um "Desfazer" volta os dois. Pagamento parcial na conta única, marcar
  como pago sem lançar, pular o mês, encerrar e reabrir.
- Cartão **Contas chegando** no Início (atrasados, de hoje e dos próximos 7 dias) e, no menu, o
  número de lembretes atrasados ou de hoje.
- Lembretes nos dados de exemplo, no backup, em "Apagar tudo" e no resumo do cofre.

### Alterado

- Formato do cofre 3: a tabela `reminders` é criada sozinha ao entrar no cofre (com uma cópia
  antes, como em toda migração). Backups antigos continuam restaurando.

## 1.0.12 - 2026-11-30

Base das versões seguintes. Não foi publicada separadamente.

### Adicionado

- **Cofres:** vários cofres independentes no mesmo computador, cada um com dono, e-mail, senha,
  código de recuperação e foto; troca de cofre e "Ocultar valores".
- **Início:** resumo do mês, saldo de hoje e o previsto, cotações (dólar, euro, Bitcoin, Ethereum),
  indicadores (Selic, CDI, IPCA), notícias de investimentos e os últimos e próximos lançamentos.
- **Lançamentos:** despesas e receitas com banco, categoria, forma de pagamento e observação;
  lista por dia, filtros e busca sem acento (também pelo valor) em todos os meses; folha "Novo"
  com "Salvar e criar outro" e "Desfazer".
- **Investimentos:** 16 tipos, aplicação, resgate e rendimento, carteira pelo custo médio, resultado
  das vendas e o código do IR de cada ativo.
- **Bancos e categorias:** cadastros prontos (18 bancos, 24 categorias), saldo por banco e exclusão
  com junção, sem perder lançamentos.
- **Relatórios:** visão geral, por categoria, 12 meses, investimentos para o IR e personalizado,
  com relatórios salvos; todos imprimem ou viram PDF.
- **Exportar:** pacote para o contador (.xlsx), CSVs, relatório anual e backup (.json), com envio
  opcional pelo próprio e-mail.
- **Configurações:** português, inglês e espanhol; real, dólar e euro; tema escuro, claro ou do
  sistema; backup e restauração.
- **Dados locais:** servidor só em `127.0.0.1`, cada cofre num arquivo SQLite, backup automático
  diário com retenção e cópia antes de qualquer troca de tudo.
- **Instalação:** scripts de configuração e de início para Windows 10/11 e macOS 12+, com um só
  Lume aberto por pasta de dados.

## [1.0.0] - 2026-11-22

Primeira versão pública e de código aberto.

### Adicionado

- Licença **AGPL-3.0** e aviso de copyright (`NOTICE`).
- Documentação técnica em `docs/`: visão geral do produto, funcionalidades, operação,
  arquitetura, modelo de dados, API local, segurança, desenvolvimento e licenças de terceiros.
- Arquivos da comunidade: `README.md` para o GitHub, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`,
  `SECURITY.md`, modelos de issue e de pull request, `CODEOWNERS` e Dependabot.
- Integração contínua no GitHub Actions: testes do back-end (Windows, macOS e Linux), checagem de
  tipos, testes de regras, montagem e testes no navegador. Releases publicadas a partir da tag,
  com o ZIP pronto para instalar.
- Configurações → Sobre: link para o código-fonte e a licença.

### Mudado

- Versão 1.0.0 em todo o projeto. Metadados de licença e repositório em `package.json` e
  `pyproject.toml`.

## 0.3.11 - 2026-11-21

### Corrigido

- Sair e trocar de cofre gravam antes o que falta; sem conexão com o Lume, perguntam em vez de
  descartar.
- Sair numa janela tranca as outras com o aviso certo.
- Depois de trocar o e-mail de acesso, a tela de entrada sugere o e-mail novo.
- "Ocultar valores" esconde também o percentual guardado do mês e o saldo no aviso de excluir banco.
- A contagem do cofre em Minha conta voltou a aparecer por extenso.
- Sessões vencidas saem da memória do servidor, com a chave do cofre.

### Adicionado

- Confirmação para remover o e-mail de envio; o menu da conta mostra o cofre aberto.

## 0.3.10 - 2026-11-21

### Adicionado

- Cópia verificada do cofre antes de restaurar um backup, carregar o exemplo ou apagar tudo. Sem
  a cópia, nada é trocado.
- Configurações mostra a última cópia do cofre; os avisos dizem o que sai e o que entra.

### Corrigido

- Desfazer uma restauração volta também idioma, tema e moeda.
- Um valor de configuração estragado não leva mais os outros de volta ao padrão.

## 0.3.9 - 2026-11-21

### Adicionado

- Exportar abre no ano da declaração e mostra o que há em cada ano; a aba Bancos da planilha traz
  o saldo em 31/12 dos dois anos; o relatório anual traz o resultado do ano e o IR retido.

### Mudado

- CSV de 100 mil lançamentos 28 vezes mais rápido; backup em JSON compacto (27% menor).

### Corrigido

- Restauração de backups grandes (acima de 50 MB), datas de amanhã em nomes de arquivo depois das
  21h, quantidades em notação científica no CSV e e-mails grandes demais.

## 0.3.8 - 2026-11-20

### Adicionado

- Relatórios salvos com período relativo ("Este mês"), "Salvar como novo", detalhe de uma
  categoria com um clique, busca sem acento e resultado de vendas no ano.

## 0.3.7 - 2026-11-20

### Adicionado

- Categorias sem nome repetido, destino sugerido ao excluir e "Ver lançamentos".

## 0.3.6 - 2026-11-20

### Corrigido

- Excluir um banco com lançamentos não muda mais o saldo total (junção de bancos).

### Adicionado

- Bancos sem nome repetido, bancos sem uso recolhidos e "Ver lançamentos".

## 0.3.5 - 2026-11-20

### Corrigido

- A carteira não conta operações com data futura; resgate acima do custo vira ganho; código do IR
  de ETFs.

### Adicionado

- Filtro da carteira pelo gráfico e posições encerradas com o resultado.

## 0.3.4 - 2026-11-20

### Adicionado

- Filtros de banco e categoria, busca pelo valor e filtros no endereço da página.

### Corrigido

- O filtro de tipo não zera mais os outros totais do mês.

## 0.3.3 - 2026-11-20

### Corrigido

- O saldo de hoje não conta lançamentos futuros, que passam a aparecer em "Próximos".

## 0.3.2 - 2026-11-20

### Adicionado

- "Salvar e criar outro", Desfazer depois de salvar, atalhos Hoje e Ontem.

## 0.3.1 - 2026-11-20

### Adicionado

- Código de recuperação do cofre, nome de cofre único e idioma na tela de entrada.

## 0.3.0 - 2026-11-19

### Adicionado

- Cofres: cada um é um arquivo SQLite com dono, e-mail e senha. Minha conta, troca de cofre e
  envio de relatórios pelo e-mail do próprio usuário.

## 0.2.0 - 2026-11-18

### Adicionado

- Interface completa no navegador (Início, Lançamentos, Investimentos, Bancos, Categorias,
  Relatórios, Exportar e Configurações), com os dados guardados no próprio navegador.

[Não lançado]: https://github.com/guilhermehenn/lume/compare/v1.5.14...HEAD
[1.5.14]: https://github.com/guilhermehenn/lume/compare/v1.0.0...v1.5.14
[1.0.0]: https://github.com/guilhermehenn/lume/releases/tag/v1.0.0
