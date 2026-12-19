# Funcionalidades

O que cada tela faz, as regras que valem e os limites. Os limites de tamanho e quantidade são
conferidos no navegador **e** no servidor (veja [Modelo de dados](dados.md#limites)). Os termos
usados aqui estão no [Glossário](#glossário).

## Sumário

- [Cofres e entrada](#cofres-e-entrada)
- [Início](#início)
- [Lançamentos](#lançamentos)
- [Novo lançamento](#novo-lançamento)
- [Cartões](#cartões)
- [Transferências e Carteira](#transferências-e-carteira)
- [Lembretes](#lembretes)
- [Investimentos](#investimentos)
- [Bancos](#bancos)
- [Categorias](#categorias)
- [Relatórios](#relatórios)
- [Exportar](#exportar)
- [Envio por e-mail](#envio-por-e-mail)
- [Minha conta](#minha-conta)
- [Configurações](#configurações)
- [Regras que valem em todo o app](#regras-que-valem-em-todo-o-app)
- [Glossário](#glossário)

## Cofres e entrada

Ao abrir, o Lume mostra a lista de cofres deste computador (o mais usado por último primeiro) ou,
se não houver nenhum, o assistente de criação.

**Criar cofre**, em passos: nome do cofre, dados do dono (nome, sobrenome, e-mail), senha e como
começar:

| Opção | O que entra no cofre |
|---|---|
| Trazer os dados deste navegador | Os dados da v0.2 guardados no navegador (aparece só se existirem). Nada é apagado do navegador. |
| Começar do zero | Os bancos e as categorias mais comuns. |
| Dados de exemplo | Seis meses de lançamentos e investimentos fictícios. |

Ao criar, o Lume mostra o **código de recuperação** uma única vez (copiar, baixar `.txt` ou
anotar), com o foco no título do cartão. O `.txt` leva a data deste computador. Enquanto o código
está na tela, recarregar ou fechar a aba pergunta antes.

**Entrar:** e-mail e senha do cofre. A tela sugere o último e-mail usado naquele cofre.

**Esqueci a senha:** e-mail + código de recuperação + senha nova. O código usado deixa de valer e
o Lume mostra um novo. Feito na tela da sessão vencida, o que ainda não tinha sido gravado vai para
o cofre, como ao entrar com a senha. Sem o código, **Não tenho o código** mostra o comando do terminal, já com o
id do cofre.

Um cofre danificado ou criado por uma versão mais nova do Lume aparece na lista com a explicação e
o que fazer, mas não abre. O danificado aparece como "Cofre ilegível" no idioma da tela, sem
contagem de lançamentos, e com o começo do id para o `restore --cofre` do terminal.

O idioma escolhido na tela de entrada vale para ela (e para o cofre que for criado ali); ao entrar,
o cofre abre no idioma dele. Vale também na tela que aparece quando a sessão vence.

Sair, trocar de cofre e excluir levam o endereço de volta ao começo (`#/`): a tela e os filtros do
cofre anterior não passam para o próximo. Com a sessão vencida, entrar de novo no mesmo cofre volta
à mesma tela; entrar em outro (pela tela trancada ou depois do Voltar do navegador) abre no Início.
Se o arquivo do cofre aberto some da pasta (apagado ou movido), a tela de entrada diz isso.

| Regra | Valor |
|---|---|
| Nome do cofre | 1 a 60 caracteres; único no computador, sem diferenciar maiúsculas nem acentos |
| Nome do dono | até 40 caracteres; sobrenome até 60 |
| E-mail | formato de e-mail, até 64 caracteres antes do @ e 254 no total (um emoji conta como um), sem ponto no começo, no fim ou dois seguidos; caracteres invisíveis colados junto (U+200B, U+2060, U+3164, seletores de variação…) saem |
| Senha | 8 a 200 caracteres (um emoji conta como um), sem espaço no começo nem no fim |
| Código de recuperação | 20 caracteres em 4 grupos (`XXXXX-XXXXX-XXXXX-XXXXX`), sem diferenciar maiúsculas; O vale como 0 e I e L como 1; um código com U (que nunca existe) é recusado na tela, sem contar tentativa |
| Tentativas erradas | 5 livres; depois espera de 30 s, 60 s, 120 s… até 5 min (por cofre) |
| Sessão | termina após 2 h sem uso ou 24 h no total; a tela tranca e nada do que estava na memória se perde |

## Início

- Saudação com o nome do dono.
- **Resumo do mês:** entrou, saiu e sobrou (com o percentual guardado). "Entrou" e "Saiu" abrem
  Lançamentos filtrado no mês. Os números são os mesmos de Relatórios → Visão geral → Este mês.
  Com os valores ocultos, a barra do mês fica neutra (a parte gasta revelaria o percentual).
- **Saldo de hoje** nos bancos (até 5: o principal primeiro, depois os maiores saldos) e o
  **previsto**, com todos os lançamentos de data futura, de qualquer mês. Bancos cadastrados sem
  saldo nenhum ganham o aviso "Nenhum banco com saldo ainda", com link para Bancos.
- **Mercado:** dólar, euro, Bitcoin, Ethereum, Selic meta, CDI e IPCA 12 meses, com a fonte de
  cada um. Sem internet, mostra o último valor conhecido marcado como desatualizado.
- **Notícias** de investimentos (InfoMoney e Money Times).
- **Contas chegando:** os lembretes atrasados, de hoje e dos próximos 7 dias (até 3, com
  **Pagar** ou **Receber** ali mesmo). Sem nada vencendo, o cartão não aparece.
- **Últimos lançamentos** e **Próximos** (os com data futura).
- **Boas-vindas** na primeira vez: escolher o banco principal e o saldo inicial, ou explorar com
  dados de exemplo.
- Lembrete para guardar o código de recuperação, enquanto ele não for confirmado.

| Dado | Atualiza |
|---|---|
| Cotações e indicadores | a cada 1 min (nova tentativa em 30 s se a internet cair) |
| Notícias | a cada 15 min (nova tentativa em 2 min) |

## Lançamentos

Lista única de despesas, receitas, operações de investimento e transferências, agrupada por dia
(Hoje, Ontem, Amanhã; os futuros marcados).

- Troca de mês (de 1900 a 2199, como as datas; um mês fora disso no endereço é ignorado), filtro
  por tipo, **banco** e **categoria**. Os filtros ficam no endereço da página (dá para voltar e
  compartilhar entre abas). As setas e o mês do meio (que volta para o mês atual) ficam com o foco
  do teclado mesmo quando o próprio clique os deixa sem efeito.
- **Busca** sem acento por nome, categoria, banco, observação ou **valor** ("45,90", ou o valor
  copiado da lista em qualquer idioma e moeda, como "−R$ 45,90", "−US$ 45,90" ou "−45,90 €": o
  sinal e a moeda são ignorados), em todos os meses. Separador de milhar só entre grupos de 3
  algarismos: "1.2.3" ou "10.12.2026" são busca por texto, não por valor.
- A transferência aparece sem sinal ("Saque · Nubank → Carteira"); com a lista filtrada por um
  banco, com o sinal do ponto de vista dele (sai: −, entra: +). Ela não entra nos totais, no saldo
  do dia nem no filtro de categoria.
- Totais do mês (Entrou, Saiu e **Investido (líquido)**, que são as aplicações menos os resgates)
  continuam visíveis ao filtrar por tipo, os dos outros tipos em cinza (legíveis, sem a cor). Com
  busca, os totais são os dos resultados. Um total grande diminui a letra para caber, sem "…".
- Cada dia com mais de um lançamento mostra o saldo do dia: o que entrou menos o que saiu, nos
  itens da lista com os filtros escolhidos (com "Despesas", é o total gasto no dia), sempre do dia
  inteiro, mesmo quando o **Mostrar mais** corta o dia.
- Mostra 300 itens por vez, com **Mostrar mais**. "Limpar filtros" e o último "Mostrar mais" somem
  depois do clique; o foco vai para o tipo ("Tudo") ou para a primeira linha nova, não para o alto
  da página.
- Clicar num item abre a edição. Excluir tem **Desfazer** no aviso, que diz o nome e põe de volta
  aquele lançamento, mesmo depois de outras exclusões.
- As parcelas de cartão aparecem no dia do vencimento da fatura, com o cartão, a parcela e a data
  da compra ("Compras · Nubank Roxinho · 3/10 · compra em 20/11"; com o ano quando a compra é de
  outro ano que a parcela), para a compra não parecer feita no dia do vencimento. Numa tela
  estreita, a data da compra não é cortada; os leitores de tela ouvem "compra no cartão em 20 de
  novembro de 2026". A busca não procura por essa data. Clicar numa parcela abre a compra inteira
  (veja [Cartões](#cartões)). Avisos com Desfazer ficam 10 s na tela e
  param de contar com o mouse ou o foco do teclado sobre eles.
- Se o disco estiver cheio ou o arquivo do cofre em uso por outro programa, nada se perde: as
  alterações ficam guardadas e o Lume tenta gravar de novo sozinho.

**Regra do saldo:** o saldo "de hoje" considera só lançamentos com data até hoje; os futuros
entram no "previsto".

**Virada do dia:** com o app aberto, "Hoje" vira "Ontem" exatamente na meia-noite (do relógio deste
computador). Os atalhos **Hoje** e **Ontem** das folhas usam o dia da hora do clique, mesmo numa
folha aberta antes da meia-noite.

## Novo lançamento

Abre pelo botão **Novo** ou pela tecla **N**. Três tipos: despesa, receita e investimento (veja
[Investimentos](#investimentos)).

| Campo | Despesa | Receita |
|---|---|---|
| Valor | obrigatório, maior que zero | obrigatório, maior que zero |
| Pago a / Recebido de | obrigatório, até 120 caracteres | obrigatório, até 120 caracteres |
| Categoria | de despesa | de receita |
| Banco | obrigatório (sugere o principal) | obrigatório |
| Data | obrigatória, com atalhos Hoje e Ontem (veja [Datas](#regras-que-valem-em-todo-o-app)) | obrigatória |
| Forma de pagamento | Pix, débito, crédito, boleto, dinheiro ou transferência (opcional) | não se aplica |
| Observação | até 500 caracteres | até 500 caracteres |

- O valor é digitado como no app do banco: os centavos entram pela direita.
- Sugere nomes já usados; ao escolher um, preenche a categoria e a forma de pagamento do último
  lançamento com aquele nome.
- **Salvar e criar outro** mantém banco e data. Depois de salvar, o aviso tem **Desfazer**. Ao
  pagar um lembrete, ele não aparece, e o atalho (Ctrl/⌘ + Shift + Enter) salva e fecha.
- Avisa quando a data está no futuro (não impede).
- **Dinheiro e Carteira andam juntos:** numa despesa, escolher **Dinheiro** tira da Carteira (e
  trocar a forma de pagamento devolve o banco de antes); escolher a Carteira deixa o pagamento em
  dinheiro. Num cofre sem Carteira, pagar em dinheiro oferece **Adicionar a Carteira**.
- Numa despesa no **crédito**, com algum cartão cadastrado, aparece **Lançar no cartão**: leva o
  que foi digitado (valor, nome, categoria, data e observação) para a folha de compra no cartão,
  onde dá para parcelar.
- Fechar com algo preenchido pede confirmação.
- Com **Ocultar valores**, o valor digitado continua à vista; o que vem do cofre (quanto havia em
  carteira, o que falta pagar de um lembrete) e a conta da quantidade pelo preço aparecem ocultos.
- Datas aceitas: de 1900 a 2199. Valor máximo: 99.999.999.999,99.

## Cartões

Controle das compras parceladas no cartão de crédito: em que fatura cai cada parcela, quanto do
limite elas ainda prendem e quanto falta pagar. Cada parcela é um lançamento de despesa no crédito,
no banco que paga a fatura e na data de vencimento da fatura dela; por isso o saldo, o previsto do
Início, os Relatórios e a exportação já contam as parcelas sem nada a mais.

Abre pelo menu **Cartões** ou pelo **Novo → Compra no cartão**.

**O cartão**

| Campo | Regra |
|---|---|
| Nome | obrigatório, até 60 caracteres; não se repete (sem diferenciar acentos e maiúsculas) |
| Fatura paga pelo | o banco de onde sai o pagamento da fatura; as parcelas são lançadas nele |
| Dia do fechamento e Dia do vencimento | de 1 a 31; num mês mais curto, vale o último dia |
| Limite | opcional; mostra quanto do limite as parcelas ainda prendem |
| Cor | começa com a do banco escolhido |

**Em que fatura cai a compra.** A fatura é identificada pelo mês do vencimento. Compra feita antes
do dia do fechamento entra na fatura que fecha naquele mês; do dia do fechamento em diante, na
seguinte. Se o vencimento é depois do fechamento, a fatura vence no mesmo mês em que fecha; senão,
no mês seguinte. A folha da compra mostra a fatura escolhida e deixa trocar ("Se o banco lançou em
outra fatura, troque aqui"):

- por uma das duas seguintes (o banco lançou depois);
- pela anterior só quando a compra é no dia do fechamento dela (há banco que põe a compra desse dia
  na fatura que fecha);
- nunca por uma fatura que fechou antes da compra: ela não aparece na lista e, se chegar a ser
  enviada, a folha mostra "Essa fatura fechou em 01/12, antes da compra. Escolha a de janeiro de
  2027 ou uma seguinte."

Como cada parcela é lançada no vencimento da fatura dela, uma compra numa fatura que fechou antes
dela apareceria em Lançamentos num dia em que nada foi comprado (uma compra de ontem em "Hoje").

**Compra gravada antes numa fatura que fechou** (de versões anteriores, ou de um backup): nada muda
sozinho ao abrir o cofre nem o backup. Ao abrir a compra, a folha avisa ("Essa fatura fechou em
01/12, antes da compra, e por isso a compra aparece em Lançamentos em 08/12. Pelos dias do cartão,
a compra é da fatura de janeiro de 2027.") e oferece **Usar a fatura de janeiro de 2027**; na lista
de faturas, essa fatura aparece com "fechou antes da compra". Salvar sem trocar continua valendo
(enquanto o cartão, a data da compra e a fatura forem os mesmos). Em Cartões, a fatura a pagar com
uma compra assim diz "1 compra feita depois do fechamento". O aviso usa os dias atuais do cartão e
só vale enquanto nenhuma parcela da compra venceu: depois disso a fatura é história, e trocá-la
cobraria de novo o que já foi pago.

**Trocar os dias do cartão** (fechamento ou vencimento):

- As compras com parcelas a vencer passam para a fatura que a data da compra indica pelos dias
  novos. Se a fatura tinha sido trocada à mão por uma seguinte (ou pela anterior, no dia do
  fechamento), a diferença continua enquanto for válida pelos dias novos; se deixar de ser, vale a
  que a data indica.
- As parcelas a vencer vão para o vencimento da fatura nova; as que já venceram ficam como foram
  pagas. Compras já quitadas não mudam.
- Uma parcela a vencer nunca vai para antes de hoje: se pelos dias novos a próxima parcela cairia
  numa fatura que já venceu, a compra anda até a primeira fatura que ainda não venceu, e as outras
  parcelas vêm atrás, uma por mês. Assim nada que estava a pagar passa a contar como pago, nem
  muda o saldo de dias que já passaram.
- Editar depois uma dessas compras sem mudar o calendário dela (cartão, data, fatura, número de
  parcelas), por exemplo só a observação, não mexe nas parcelas que já venceram.
- Num mês com uma parcela já paga no vencimento antigo e outra a vencer no novo, Cartões mostra as
  duas faturas do mês separadas: a paga não volta a ser cobrada nem prende o limite.
- O aviso diz quantas compras mudaram de fatura ("Cartão atualizado: 2 compras mudaram de
  fatura") e tem **Desfazer**, que volta o cartão, as compras e as parcelas. Uma compra lançada ou
  mexida depois da troca fica como a pessoa deixou, mas vai para a fatura que os dias de volta
  indicam (nunca fica numa fatura que fechou antes dela).
- Trocar só o banco que paga a fatura leva as parcelas a vencer para o banco novo, sem mudar de
  fatura.

**A compra**

| Campo | Regra |
|---|---|
| Valor | o total ou o valor de cada parcela (**O total** / **A parcela**); ir e voltar sem mexer mantém o total |
| Cartão e Parcelas | à vista ou de 2 a 48 parcelas |
| Pago a, Categoria (de despesa), Data da compra e Observação | como no [Novo lançamento](#novo-lançamento) |
| Primeira parcela na fatura de | a que a data indica; dá para escolher uma das duas seguintes, ou a anterior quando a compra é no dia do fechamento dela; nunca uma que fechou antes da compra |
| Já pagas antes | aparece quando alguma parcela já venceu pela data da compra (não na compra à vista); começa com as já vencidas, até a penúltima, para que ao menos uma vire lançamento; as já pagas antes de usar o Lume não viram lançamento |

- A divisão é exata e os centavos que sobram ficam na primeira parcela (R$ 1.000,01 em 10x: 1 de
  R$ 100,01 e 9 de R$ 100,00), como os bancos fazem.
- A prévia diz as parcelas, de qual fatura a qual ("10x de R$ 100,00, de fev/2027 a nov/2027") e o
  limite que sobra; passar do limite avisa ("Passa do limite do cartão em R$ 650,00."), mas não
  impede.
- Uma parcela já venceu quando a data de vencimento dela passou: conta como paga.
- Editar refaz as parcelas com os mesmos lançamentos (mais parcelas criam as que faltam; menos
  tiram as que sobram). Salvar tem **Desfazer**, que volta a compra como era.

**A tela**

- No topo, para o cartão escolhido: a **fatura a pagar** (a fechada, ou a atual se não houver),
  o **limite disponível** (limite menos as parcelas que ainda não venceram; sem limite, o quanto
  está preso em parcelas) e quanto **falta pagar em parcelas**, com quantas compras e até quando.
- **Faturas:** as próximas 6 (com **Mostrar mais**) e, recolhidas, as anteriores. Cada uma com a
  situação (**Fechada**: a pagar; **Aberta**: recebe as compras de hoje), o fechamento, o
  vencimento, quantas compras e o total. Abrir uma fatura lista as parcelas dela ("Fast Shop ·
  Geladeira 3/10"), e cada uma abre a compra. A fatura a pagar com compra gravada depois do
  fechamento dela avisa ("1 compra feita depois do fechamento").
- **Compras parceladas** em aberto, a mais próxima de vencer primeiro: a parcela da vez, quantas
  faltam, o valor por mês e quanto falta pagar. As quitadas ficam recolhidas. Com muitas compras, a
  lista mostra 50 de cada vez, com "Mostrar mais". Compras à vista aparecem só nas faturas.
- Com mais de um cartão, a barra no topo escolhe o cartão (a escolha fica no endereço da página).

**Ações**, todas com **Desfazer**:

| Ação | O que faz |
|---|---|
| Antecipar parcelas | as parcelas que ainda não venceram passam para a fatura aberta; aparece só na compra que já começou (a primeira fatura dela não vem depois da aberta) e ainda tem parcelas depois da aberta |
| Excluir a compra | tira todas as parcelas dela, inclusive as já vencidas (para manter o que já foi pago, edite a compra) |
| Excluir o cartão | as compras saem de Cartões; as parcelas continuam em Lançamentos como despesas no crédito, com a parcela na observação ("Geladeira · 3/10"; numa observação comprida, o corte é na observação, e a parcela fica inteira no fim). O **Desfazer** traz o cartão de volta com as compras cujas parcelas ninguém mexeu depois; a compra com uma parcela editada ou excluída depois fica em Lançamentos, como está, e o aviso diz quantas |
| Trocar os dias (fechamento ou vencimento) ou o banco do cartão | as compras com parcelas a vencer vão para a fatura certa pelos dias novos; muda só as parcelas que ainda não venceram, e nenhuma vai para antes de hoje (veja **Trocar os dias do cartão**). Sem compras a mudar, o aviso não tem Desfazer |

## Transferências e Carteira

Dinheiro que muda de conta: **saque** (de um banco para a Carteira), **depósito** (da Carteira
para um banco) ou **entre contas** (um Pix para a própria poupança). Uma transferência não é
despesa nem receita: tira de uma conta e põe na outra. Mexe no saldo de cada banco, mas não no
saldo total, nos totais de Lançamentos nem nos Relatórios.

Abre pelo **Novo → Transferência**, pelo botão **Transferir** em Bancos ou pelo menu de cada banco.

| Campo | Regra |
|---|---|
| Tipo | **Saque**, **Depósito** ou **Entre contas** (aparece quando há uma carteira); escolher o tipo acerta as duas contas |
| Valor | obrigatório, maior que zero |
| Sai de / Entra em | duas contas diferentes; o botão ⇅ troca as duas |
| Data | obrigatória, com Hoje e Ontem |
| Observação | até 500 caracteres |

- Sem nada escolhido, a folha começa como um saque da conta principal para a Carteira.
- Mostra com quanto a carteira fica depois ("Carteira fica com R$ 313,00.") e avisa se o dinheiro
  em espécie ficaria negativo (não impede).
- Salvar, editar e excluir têm **Desfazer**.

**A Carteira.** Os cofres novos já vêm com a Carteira (banco do tipo dinheiro em espécie, sem código,
com o nome no idioma do cofre). Em Bancos ela fica sempre à vista, mesmo sem uso, com **Sacar
dinheiro**, **Depositar num banco** e **Conferir o dinheiro** no menu. Num cofre de antes da v1.3.0,
Bancos mostra o cartão **Carteira física** com **Adicionar a Carteira**.

**Conferir o dinheiro.** A pessoa conta o que tem na carteira; o Lume mostra o saldo que tem
("No Lume: R$ 200,00") e a diferença. Faltou: vira uma despesa em dinheiro, hoje, "Gasto sem
anotar" (categoria Outras despesas, que dá para trocar). Sobrou: vira uma receita "Dinheiro sem
anotar" (Outras receitas). Bateu: nada é lançado. O aviso tem **Desfazer**.

## Lembretes

Contas a pagar e a receber que ainda não aconteceram, inclusive as informais: o boleto do mês, a
parcela do celular, o dinheiro emprestado a um amigo. Um lembrete não é um lançamento: ele vira
lançamento quando é pago, e só então mexe no saldo.

Abre pelo menu **Lembretes** (o número ao lado conta os atrasados e os de hoje) ou pelo **Novo →
Lembrete**.

| Campo | Regra |
|---|---|
| Tipo | **A pagar** ou **A receber** |
| Descrição | obrigatória, até 60 caracteres ("Conta de luz", "Celular em 12x") |
| Pagar a / Receber de | opcional, até 120 caracteres; sem ele, o lançamento usa a descrição |
| Valor (ou valor da parcela) | opcional: zerado vale "a definir" e é informado na hora de pagar |
| Repete | **Uma vez**, **Todo mês** ou **Parcelado** |
| Parcelas e Já pagas | só no parcelado: de 2 a 420 parcelas; "já pagas" de 0 ao total |
| Vencimento | obrigatório no mensal e no parcelado; na conta de uma vez, opcional (sem data é um acerto informal). Uma data digitada pela metade não vira "sem data": a folha avisa |
| Observação | até 500 caracteres |

**Como o vencimento anda.** O lembrete guarda o próximo vencimento e o dia combinado: pagar a conta
do mês (ou a parcela) passa o vencimento para o mês seguinte, no mesmo dia; num mês mais curto,
vence no último dia, e no seguinte volta ao dia combinado (31/01 → 28/02 → 31/03). A última
parcela paga conclui o lembrete.

**Pagar pelo Lume.** **Pagar** (ou **Receber**) abre a folha de lançamento já preenchida: o valor
da vez, quem recebe e, na observação, a descrição e a parcela ("Celular em 12x · Parcela 5 de
12"). Se o nome já apareceu num lançamento, a categoria e a forma de pagamento vêm dele; o banco e a
data ficam com você. Ao salvar, o lançamento e o lembrete mudam juntos, numa gravação só, e o
**Desfazer** do aviso volta os dois. Na conta de uma vez com valor, lançar menos do que falta
registra um **pagamento parcial** ("R$ 50,00 recebidos de R$ 200,00"); o resto continua no lembrete.
Se o lembrete mudar em outra aba com a folha aberta (pago, pulado, editado, encerrado), a folha avisa
e fecha sem lançar: a parcela e o valor dela já não valem.

**Outras ações** (menu de cada linha), todas com **Desfazer**. O Desfazer de uma ação (e o do
pagamento) não passa por cima do que veio depois: se o lembrete mudou depois dela (pago de novo,
editado, encerrado, excluído, inclusive em outra aba), ele avisa "o lembrete mudou depois" e deixa
como está.

| Ação | O que faz |
|---|---|
| Marcar como pago / recebido | avança como se tivesse pago, **sem** criar lançamento (já lançado à mão, ou fora do controle do Lume) |
| Pular este mês | só no mensal: o vencimento vai para o mês seguinte |
| Encerrar | conclui sem pagar (assinatura cancelada, dívida perdoada, parcelas quitadas antes) |
| Reabrir | volta a lembrar; no parcelado concluído, a última parcela volta a ficar em aberto |
| Editar / Excluir | excluir não apaga os lançamentos já feitos a partir dele |

**A tela.** No topo, quanto há **a pagar** e **a receber** nos próximos 30 dias (contando os
atrasados; os de valor a definir aparecem à parte) e quantos estão **atrasados**. A lista vem por
situação: Atrasados, Hoje, Próximos 7 dias, Mais adiante, Sem data e, recolhidos, os Concluídos.
O filtro **Todos / A pagar / A receber** fica no endereço da página. Com muitos lembretes, cada
grupo mostra 50 de cada vez, com "Mostrar mais". Parcelados e contas pagas por partes mostram uma
barra do quanto já foi. Com **Ocultar valores**, os valores somem também das linhas, dos avisos e
da folha (o já pago por partes e o total das parcelas que faltam).

## Investimentos

**Tipos (16):** poupança, CDB, LCI/LCA, CRI/CRA, debênture, Tesouro Direto, ações, FII, Fiagro,
ETF, BDR, fundos, previdência, criptomoedas, ouro e outros.

**Operações:** aplicação, resgate e rendimento. Cada tipo pede só os campos que o contador
precisa e mostra o **Grupo/Código** da ficha Bens e Direitos (IR 2026).

| Regra | Detalhe |
|---|---|
| Quantidade | obrigatória nos tipos negociados por cotas (ações, FII, ETF, BDR, cripto…); opcional nos fundos (cotas); até 8 casas decimais (mínimo 0,00000001) e abaixo de 1 quatrilhão. Escrita como o app mostra no idioma, "1.500" é mil e quinhentos ("1,500" em inglês); "0.5" e "1.5" continuam decimais. Ao editar, aparece sem o separador de milhar ("1500"). Como numa planilha, guarda cerca de 15 algarismos no total: quantidades enormes perdem as últimas casas |
| Valor pela quantidade | quantidade × preço preenche o valor (+ taxas na aplicação, − taxas no resgate) até a pessoa digitar o valor; no rendimento e nos tipos sem quantidade e preço, não há conta. O que ficou num campo que o tipo não usa (taxas, CNPJ) não entra no valor nem é gravado |
| Rendimento | sem quantidade, preço nem taxas; tipo do rendimento (dividendo, JCP, juros, rendimento de FII, outro) e IR retido opcional |
| IR retido e taxas | não podem passar do valor da operação |
| Tesouro Direto | título obrigatório (Selic, IPCA+, Prefixado, Renda+, Educa+) |
| CNPJ | numérico ou alfanumérico (padrão novo da Receita), com dígitos verificadores conferidos |
| Resgate | o formulário mostra quanto havia em carteira na data: a quantidade (ou as cotas do fundo) e, nos tipos sem quantidade, o custo |
| Data futura | operações futuras não entram na carteira de hoje |

**Carteira:** posição por ativo pelo **custo médio** até hoje, rendimentos do ano e resultado em
vendas e resgates (resgate acima do custo vira ganho).

- Tipos com quantidade: a venda baixa o custo médio das unidades vendidas. Fundos com as cotas
  anotadas em todas as aplicações seguem a mesma conta pelas cotas (resgatar todas encerra a
  posição, com o ganho ou o prejuízo); sem as cotas, o resgate baixa o custo pelo valor, como na
  renda fixa.
- Clicar num tipo, na fatia do gráfico ou na legenda, filtra a carteira (clicar de novo, ou no "×",
  tira o filtro; o filtro também sai sozinho quando o tipo deixa de ter posição aberta e sai do
  gráfico). Com "Ocultar valores", o gráfico fica neutro e as quantidades somem.
- Abaixo de 1440 px de largura, o gráfico e a carteira ficam um embaixo do outro, com a legenda ao
  lado do gráfico quando cabe.
- Cada posição abre os números, o código do IR (no celular, ele fica aqui), atalhos de aplicação,
  resgate e rendimento já preenchidos (o rendimento de um FII já vem como "Rendimento de FII") e o
  histórico: a operação, a data e a quantidade, com as
  agendadas marcadas, 50 operações por vez, com **Mostrar mais**.
- Posições encerradas aparecem à parte, com o resultado. A carteira mostra 200 posições por vez,
  com **Mostrar mais**.

## Bancos

- Vem com os 18 principais bancos do Brasil, com código COMPE, e a Carteira, para o dinheiro em
  espécie (veja [Transferências e Carteira](#transferências-e-carteira)).
- Saldo de hoje por banco, e o total de hoje e o previsto (com os lançamentos futuros). O
  principal e os mais usados aparecem primeiro; bancos sem uso ficam recolhidos (a Carteira, nunca).
- **Transferir** (no topo e no menu de cada banco) abre a folha de transferência.
- Busca sem acento, pelo nome ou pelo código. **Ver lançamentos** abre a lista filtrada.
- Tipos: conta corrente, banco digital, poupança, corretora, dinheiro e outro.

| Regra | Detalhe |
|---|---|
| Nome | 1 a 60 caracteres; não se repete (sem diferenciar acentos e maiúsculas) |
| Código COMPE | opcional, 3 dígitos; dinheiro em espécie não tem código. Colado com outros caracteres (" 341", "341-7"), ficam só os dígitos |
| Saldo inicial | pode ser negativo: "-" troca o sinal (antes, durante ou depois dos números; com tudo selecionado, começa do zero) e "+" deixa positivo, também no teclado do celular; um valor colado ("−R$ 50,00") mantém o sinal |
| Principal | só um por cofre, também quando duas janelas trocam o principal ao mesmo tempo (vale o da janela que grava por último) |
| Editar com outra aba mudando o mesmo banco | a edição grava só o que foi mudado nela; o resto fica como a outra aba deixou (uma junção feita lá, com o saldo inicial e o principal, não se perde). Se a outra aba excluir o banco, a edição avisa "Não encontrado" e fecha |
| Excluir banco sem uso | exclusão simples, com Desfazer |
| Excluir banco com lançamentos | **junção**: lançamentos, operações, saldo inicial e o posto de principal vão para o banco escolhido; relatórios salvos passam a filtrar o destino. O saldo total não muda. Com Desfazer |
| Excluir o banco que paga a fatura de um cartão | o cartão passa a ter a fatura paga pelo banco escolhido, junto com as parcelas |
| Excluir banco com transferências | as transferências passam para o destino; as que eram entre os dois (ficariam do destino para ele mesmo) saem. O **Desfazer** devolve as duas |
| Desfazer | o aviso diz o nome do banco e põe de volta só ele: os lançamentos movidos que continuam no destino, o saldo inicial, o principal (se o destino ainda for o principal por causa da junção) e o filtro dos relatórios salvos. Vale mesmo depois de outras exclusões ou lançamentos novos. Se o banco que recebeu a junção foi excluído depois (juntado a um terceiro), o Desfazer da primeira exclusão é recusado ("os dados mudaram depois"); desfeitas na ordem inversa, as duas voltam |

## Categorias

- 16 de despesa e 8 de receita prontas, com ícone e cor; os nomes delas aparecem traduzidos.
- Abas de despesas e receitas (a aba fica no endereço), com o número de lançamentos e o total do
  mês. **Ver lançamentos** abre a lista filtrada.

| Regra | Detalhe |
|---|---|
| Nome | até 60 caracteres; não se repete dentro do mesmo tipo (inclusive com o nome traduzido das prontas) |
| Tipo | travado quando a categoria já tem lançamentos |
| Excluir categoria em uso | move os lançamentos para outra do mesmo tipo ("Outras despesas" ou "Outras receitas" vem sugerida), com Desfazer; as compras no cartão e as parcelas delas vão juntas |
| Desfazer | o aviso diz o nome da categoria e põe de volta só ela: os lançamentos movidos que continuam no destino e o filtro dos relatórios salvos. Vale mesmo depois de outras exclusões ou alterações. Se a categoria que recebeu a junção foi excluída depois (juntada a uma terceira), o Desfazer da primeira é recusado ("os dados mudaram depois"); desfeitas na ordem inversa, as duas voltam |
| Duas janelas | se a outra janela lançou na categoria que esta exclui, a exclusão é cancelada (o resto da junção é gravado); se excluiu a categoria em que esta lança, a categoria volta com o lançamento. O mesmo vale para bancos. Se a outra aba excluir a categoria com a folha de edição ou a pergunta de excluir aberta, elas avisam "Não encontrado" e fecham; se lançar nela com o tipo trocado na folha, o tipo volta ao da categoria. A edição grava só o que foi mudado nela: o que a outra aba mudou na mesma categoria (nome, cor, ícone) continua como ficou |
| Cartão da categoria | o nome aparece inteiro, em até duas linhas (sem partir palavra); se o total do mês não deixa, ele desce para a linha de baixo. Um nome que não cabe em duas linhas termina em "…" e aparece inteiro com o mouse em cima. Três colunas a partir de 1440 px |

## Relatórios

| Aba | Conteúdo |
|---|---|
| Visão geral | Entradas, saídas e resultado do período, com as datas à vista e médias por mês (períodos de 2 meses ou mais; contam só os meses que já começaram, sem o agendado dos seguintes) |
| Por categoria | Participação de cada categoria; clicar abre o detalhe no personalizado |
| 12 meses | Evolução mês a mês |
| Investimentos (IR) | Posição em 31/12, resultado de vendas e resgates no ano, rendimentos com IR retido |
| Personalizado | Filtros (período, tipos, bancos, categorias, texto), busca sem acento, agrupamento por categoria, banco, mês ou nome (200 grupos por vez, com "Mostrar mais"; o total conta todos), exportação CSV e relatórios salvos |

- Períodos rápidos: este mês, mês passado, últimos 3 e 12 meses, este ano e ano passado. Um
  relatório salvo com período rápido é recalculado ao abrir ("Este mês" abre sempre no mês atual).
  Com a tela aberta na virada do dia, o período rápido passa para as datas do dia (na meia-noite de
  31/12, "Este mês" vira janeiro); datas escolhidas ficam como estão.
- **Escolher datas:** De e Até são campos de data (veja
  [Datas](#regras-que-valem-em-todo-o-app)). No calendário do De, os dias depois do Até ficam
  apagados; no do Até, os dias antes do De. Digitar uma ponta depois da outra leva a outra junto;
  texto que não forma uma data (ou fora de 1900–2199) não muda o período e, ao sair do campo, volta
  à data que vale.
- **Salvar alterações** e **Salvar como novo**. Nome do relatório: até 60 caracteres, sem repetir.
- Excluir um relatório salvo tem **Desfazer**: o aviso diz o nome e põe de volta só ele (no fim da
  lista), mesmo depois de outras alterações; se ele estava aberto, volta aberto.
- Duas janelas: um relatório salvo com uma categoria ou um banco que a outra janela excluiu é
  gravado sem eles; excluir aqui o que um relatório salvo lá filtra tira do filtro dele. O relatório
  aberto aqui que a outra janela excluiu deixa de estar aberto: o botão volta a ser **Salvar
  relatório** e grava um novo com o que está na tela.
- **Ocultar valores** esconde também a proporção: as barras dos gráficos ficam iguais e neutras.
- Quando a tabela não cabe no cartão (celular, tablet, notebook com o menu ao lado, a folha A4 da
  impressão), as tabelas de Evolução, Investimentos e Personalizado viram listas, com cada valor
  nomeado; a largura que a tabela precisa vem dos valores e nomes que ela mostra. Na lista do IR, o
  nome do ativo aparece inteiro e o CNPJ numa linha só.
- Os cartões de número mostram o valor inteiro: a partir de 1280 px, cinco lado a lado quando o
  valor mais largo cabe com letra de 16 px (senão, quatro); três por linha abaixo disso e, no
  celular, dois (ou um, com valores muito altos); se ainda faltar espaço, a letra diminui. O total
  e o nome no centro do gráfico de Por categoria também cabem no furo.
- Nas tabelas, cada valor fica numa linha só (em inglês, o "−" não se separa do valor).
- Os nomes de categoria ocupam até duas linhas sem partir palavra (o valor desce se precisar). Com
  "Escolher datas", De e Até descem para a linha de baixo quando não cabem lado a lado.
- Tudo imprime ou vira PDF pelo navegador, com a aba e o período no topo.
- Até 200 relatórios salvos por cofre.

## Exportar

| Arquivo | Conteúdo |
|---|---|
| Pacote para o contador (`lume-ir-AAAA.xlsx`) | Leia-me; Posição 31-12 com Grupo/Código, CNPJ, quantidade, preço médio e custo em 31/12 dos dois anos; Rendimentos com IR retido; Lançamentos; Investimentos; Transferências (quando há alguma no ano: saques, depósitos e entre contas); Resumo mensal; Por categoria (o percentual vai exato para a célula); Bancos com o saldo em 31/12 dos dois anos (contando as transferências) |
| CSVs (`lume-lancamentos-AAAA.csv`, `lume-investimentos-AAAA.csv`) | Lançamentos e investimentos do ano, com proteção contra fórmulas |
| Relatório anual | Para imprimir, salvar em PDF ou mandar por e-mail, com o resultado do ano e o IR retido |
| Backup (`lume-backup-AAAA-MM-DD.json`) | Todos os dados e configurações do cofre, para restaurar em qualquer cofre |

- Abre no **ano da declaração**: até junho, o ano anterior. O ano escolhido fica no endereço
  (`#/export?year=AAAA`): voltando do relatório anual ou com F5, continua o mesmo; um ano que não
  está na lista abre no padrão.
- Mostra quantos lançamentos e operações cada ano tem e avisa em vez de gerar arquivo vazio.
- **Ano que ainda não terminou:** o que está agendado até 31/12 entra nos arquivos; a tela, o
  Leia-me e o relatório anual dizem quantos são.
- O Leia-me diz o ano-calendário e o ano da declaração ("ano-calendário 2026, declaração de
  2027"). O aviso depois de baixar diz o nome do arquivo.
- **CNPJ:** na Posição 31-12, o em vigor no fim do ano (o da última operação até 31/12, pela data;
  sem nenhuma até lá, o primeiro informado depois). Um rendimento lançado sem o CNPJ leva o da
  posição na data dele. Rendimento sem tipo (de um backup antigo) aparece como "Outro", como no
  relatório anual.
- **Sessão:** antes de cada arquivo, o Lume confere a sessão. Vencida (2 h sem uso, ou o Lume
  reiniciado), a tela tranca e nenhum arquivo sai. Sem conexão com o Lume, o arquivo sai do que está
  na tela (o backup guarda até o que ainda não foi gravado).
- **Relatório anual:** com "Ocultar valores", os valores ficam ocultos na tela e saem na
  impressão, no PDF e no e-mail; no celular, as tabelas largas viram listas; a coluna Resgates
  aparece no ano em que houve; o PDF salvo leva o nome do relatório. Os quatro números do topo
  ficam inteiros (a letra diminui para caber e, no celular, ficam um por linha quando não cabem
  dois); "Gerado em" e o aviso de agendados acompanham a data com a tela aberta; o relatório de um
  ano sem dados não vai por e-mail (o Lume avisa). No menu, Exportar fica marcado.
- Tudo é gerado no próprio computador. A planilha é montada em partes, com o carregando à vista; num
  cofre grande (100 mil lançamentos), a tela ainda para por cerca de meio segundo em alguns momentos.
- Os códigos do IR são sugestões; o contador confere.

## Envio por e-mail

Disponível em Exportar, nos relatórios personalizados e no relatório anual, depois de configurar
o e-mail de envio em Minha conta. O Lume usa a **conta de e-mail do próprio usuário** (SMTP) e
manda para o e-mail do cofre.

| Regra | Valor |
|---|---|
| Anexos | até 15 MB somados, no máximo 10 por mensagem |
| Envios | até 20 a cada 10 minutos por cofre |
| Segurança | STARTTLS ou SSL/TLS (sem criptografia só para servidores no próprio computador) |
| Cópia por e-mail | se ligada, todo arquivo baixado também é enviado |
| Sem a conta configurada | o Lume avisa, com o atalho para Minha conta, antes de montar o arquivo; a conta salva em outra aba vale sem recarregar |
| Anexo | vai com o tipo sem parâmetros (`text/csv`, e não `text/csv;charset=utf-8`), como o servidor aceita |

## Minha conta

- Nome, sobrenome, e-mail e foto (JPG, PNG ou WebP, até 300 KB; o conteúdo tem de ser do tipo do
  arquivo). Trocar o e-mail pede a senha atual. Ao salvar, o que não foi mexido vai como está no
  cofre (o e-mail trocado em outra janela não volta ao antigo). Pôr ou tirar a foto mostra um aviso.
- **Senha de acesso:** trocar a senha encerra as outras sessões do cofre.
- **Código de recuperação:** gerar um novo (pede a senha; o anterior deixa de valer). Com o código
  novo na tela, fechar a folha (ou a aba) pergunta antes, porque o código só aparece uma vez.
- **E-mail para envio de relatórios:** serviço (Gmail, Outlook.com, Microsoft 365, Yahoo, iCloud ou outro),
  servidor (nome do servidor ou um endereço IPv6), porta, segurança, usuário e senha de app;
  **Enviar teste** (o e-mail de teste sai no idioma do cofre); remover pede confirmação
  e desliga a cópia por e-mail. Num servidor próprio, o usuário pode não ser um e-mail (ex.:
  `apikey`); os arquivos saem com o e-mail do cofre como remetente. O teste usa o que está salvo:
  com alterações na tela, ele fica indisponível até salvar. Sem e-mail configurado, a cópia por
  e-mail fica indisponível.
- **Renomear** o cofre (Enter grava e Esc desiste, sem sair do campo), **Trocar de cofre**,
  **Sair** e **Excluir cofre** (pede a senha; o arquivo vai para a lixeira da pasta de dados, com
  backup antes).
- Sair, trocar de cofre e excluir gravam antes o que falta. Se o Lume não responder, Sair e Trocar
  perguntam antes de descartar; Excluir não exclui e pede para esperar "Salvo no cofre". Se outro
  programa prender o arquivo do cofre por mais de alguns segundos (um antivírus, um programa que
  abre o arquivo), Excluir também não exclui nada, e dá para tentar de novo.
- Depois de cada ação (salvar, trocar a senha, a foto, o e-mail de envio), o foco continua no
  botão usado ou, se ele some, no mais próximo.
- Senhas erradas: depois de algumas, o cofre pede uma espera (a mesma da tela de entrada), e a
  tela diz quanto tempo falta.
- Ao voltar para a janela, a tela busca de novo o perfil, o e-mail de envio e o nome do cofre (que
  podem ter mudado em outra janela).

## Configurações

| Item | Detalhe |
|---|---|
| Idioma | Português (Brasil), inglês, espanhol |
| Moeda de exibição | Real, dólar ou euro. Muda só como os valores aparecem; nada é convertido |
| Tema | Escuro, claro ou o do sistema |
| Ocultar valores | Também pela tecla **H** ou pelo olho na barra. Esconde valores, percentuais e a proporção dos gráficos (que ficam neutros), inclusive no relatório anual e nos avisos que já estão na tela; o relatório anual impresso (ou em PDF) e os arquivos exportados levam os valores, e as outras telas saem impressas como estão na tela. Vale em todas as janelas abertas |
| Backup | Fazer backup (`.json`) e restaurar um backup (até 256 MB) |
| Dados de exemplo | Troca os dados do cofre pelos de exemplo (a Carteira vem no idioma do cofre) |
| Apagar tudo | Deixa o cofre vazio (lançamentos, transferências, investimentos, relatórios salvos, lembretes e cartões); bancos, a Carteira e as categorias voltam ao padrão |
| Última cópia | Data da cópia automática mais recente e quantas há |
| Sobre | Versão, licença e link para o código |

Antes de restaurar, carregar o exemplo ou apagar tudo, o Lume guarda uma **cópia verificada** do
cofre; sem a cópia, nada é trocado, nem o idioma, o tema e a moeda que vêm com um backup (eles só
valem depois que os dados do backup são gravados). Cada aviso diz o que vai sair e o que vai
entrar: cada tipo que existe (lançamentos, transferências, operações, relatórios, lembretes e
cartões) e, num cofre sem nenhum deles, os bancos e as categorias ajustados (saldo inicial, banco
principal, nomes criados ou mudados). Com algo assim a perder, o aviso do exemplo fica vermelho e
o de Apagar tudo oferece um backup antes. O de restaurar cita as configurações do arquivo que
mudam (idioma, tema, moeda, "Ocultar valores" e a cópia por e-mail); uma configuração inválida
no arquivo fica de fora sozinha. O aviso de sucesso, com o **Desfazer**, aparece depois de a troca
ser gravada; sem a cópia, a tela diz isso e nada muda, e um **Desfazer** recusado continua à mão
para tentar de novo. O **Desfazer** de cada aviso volta àquela troca, mesmo com outra depois; o que mudou
depois dela também volta, e o Lume guarda uma cópia do cofre antes. Um backup antigo com relatório
salvo filtrando um banco ou uma categoria que não está no arquivo volta sem esse filtro.

## Regras que valem em todo o app

**Menu lateral**

As telas ficam em grupos com título, nesta ordem:

| Grupo | Telas |
|---|---|
| (sem título) | Início |
| Dia a dia | Lançamentos, Cartões, Lembretes |
| Patrimônio | Investimentos, Bancos |
| Análise | Relatórios, Exportar |
| Ajustes | Categorias, Configurações |

Em inglês, os grupos são Day to day, Assets, Insights e Setup; em espanhol, Día a día,
Patrimonio, Análisis e Organización (a tela Configurações já se chama Ajustes em espanhol). O
logotipo e o botão **Novo** ficam no alto; **Ocultar valores**, o estado do salvamento e a conta
ficam no pé. Numa janela baixa, só a lista de telas rola: o alto e o pé continuam à vista, a borda
da lista esmaece do lado em que há mais itens (sem apagar o item seguinte) e a tela aberta é trazida
para a vista, também depois de redimensionar a janela, dar zoom ou girar o celular. Abaixo de 480 px
de altura, a barra inteira rola. Na tela estreita, o menu abre numa gaveta, com os mesmos grupos.
No alto contraste do Windows, a tela aberta usa as cores de seleção do sistema e nada esmaece; com
"mais contraste", também nada esmaece. Nome, e-mail e cofre cortados com "…" aparecem inteiros ao
passar o mouse.

**Atalhos de teclado**

| Tecla | Ação |
|---|---|
| N | Novo lançamento |
| / | Buscar |
| H | Ocultar ou mostrar valores |
| Ctrl/⌘ + Enter | Salvar |
| Ctrl/⌘ + Shift + Enter | Salvar e criar outro |
| Alt/⌥ + ↓ | Abrir o calendário de um campo de data |

**Datas**

Todo campo de data (lançamento, compra no cartão, transferência, investimento e vencimento do
título, vencimento do lembrete, De e Até dos relatórios) é do Lume, igual em todos os navegadores:

- **Digitando:** no formato do idioma do Lume, não no do navegador: dd/mm/aaaa em português e
  espanhol, mm/dd/yyyy em inglês. As barras entram sozinhas; também valem 8/12 (ano de hoje),
  8/12/26, 08122026 e, colado, 2026-12-08 (espaços nas pontas do que foi colado não contam). Ao sair
  do campo, o texto fica completo (08/12/2026). ↑ e ↓ mudam o dia, o mês ou o ano onde está o cursor.
  Numa folha, Enter salva, como antes.
- **Data que não existe** (31/02/2026) ou pela metade fica como foi digitada, em vermelho, e a folha
  avisa ao salvar; nunca vira "sem data" calada. Datas aceitas: de 1900 a 2199.
- **Calendário:** pelo ícone do campo (ou Alt/⌥ + ↓). Abre no dia escolhido (ou em hoje), com hoje
  em azul e o escolhido marcado; a semana começa no domingo (português e inglês) ou na segunda
  (espanhol). O título ("Dezembro de 2026") leva aos meses e, de lá, aos anos; ‹ e › trocam o mês.
  **Hoje**, no rodapé, escolhe hoje. Abre embaixo do campo (ou em cima) e aparece sempre inteiro:
  numa janela baixa, a folha rola o que falta e, se ainda não couber, ele abre à esquerda da data.
- **Teclado no calendário:** setas andam pelos dias; Home e End vão ao começo e ao fim da semana;
  PageUp e PageDown trocam o mês (com Shift, o ano); Enter ou Espaço escolhem; Esc fecha só o
  calendário (a folha continua aberta). Com o calendário aberto, Ctrl/⌘ + Enter escolhe o dia e não
  salva a folha; o próximo Ctrl/⌘ + Enter salva.

**Grupos de opções** (tipo do lançamento, operação, forma de pagamento, filtros de tipo, tema…)

- Uma parada do Tab: a opção escolhida (ou a primeira, sem nenhuma). As setas trocam a opção e o
  foco vai junto. Na forma de pagamento, Espaço (ou o clique) na escolhida desmarca.

**Folhas**

- Com uma folha aberta, o foco fica nela e a página atrás não responde a clique nem a teclado (os
  avisos, sim). Ao abrir, o foco vai para o primeiro campo. Uma folha que abre outra ("Novo cartão"
  na compra sem cartão, "Lançar no cartão" na despesa) deixa o foco na nova, também depois que a
  anterior sai.
- "Continuar editando" no "Descartar?" e o "Desfazer" (ou o X) de um aviso devolvem o foco para onde
  ele estava. Na despesa em "Salvar e criar outro", desfazer o lançamento anterior leva ao valor.

**Gravação e várias janelas**

- Cada ação aparece na hora; a gravação no cofre acontece logo depois, em segundo plano.
- Sem conexão com o servidor local, as mudanças ficam na memória e o Lume tenta de novo; a barra
  lateral mostra "Sem conexão com o Lume" e fechar a aba pede confirmação.
- Várias abas do mesmo cofre se mantêm atualizadas. Se duas gravam ao mesmo tempo, a mais recente
  vence, item a item.
- Abrir outro cofre numa aba tranca as outras abas daquele navegador.

**Quantidades máximas por cofre:** 500 bancos, 500 categorias, 200 mil lançamentos, 100 mil
operações de investimento, 100 mil transferências, 200 relatórios salvos, 2 mil lembretes, 50 cartões
e 20 mil compras no cartão (cada uma com até 48 parcelas, que contam como lançamentos). No teto, a
folha avisa ("O cofre chegou ao limite de 200.000 lançamentos.") e não grava; o que foi digitado
continua nela.

## Glossário

| Termo | Significado |
|---|---|
| **Cofre** | Um conjunto de dados independente (bancos, categorias, lançamentos, transferências, investimentos, relatórios, lembretes, cartões e configurações), guardado num arquivo SQLite próprio, com dono e senha. |
| **Dono** | A pessoa cadastrada no cofre: nome, e-mail, foto e senha. Um cofre tem um dono só. |
| **Código de recuperação** | Código de 20 caracteres mostrado ao criar o cofre; permite criar uma senha nova sem perder dados. |
| **Lançamento** | Uma despesa ou receita, com valor, data, banco e categoria. |
| **Lembrete** | Uma conta a pagar ou a receber que ainda não aconteceu (única, mensal ou parcelada). Vira lançamento quando é paga. |
| **Cartão** | Um cartão de crédito: o banco que paga a fatura, os dias de fechamento e de vencimento e, se quiser, o limite. |
| **Fatura** | O que vence num mês num cartão, identificada pelo mês do vencimento. Fechada (a pagar), aberta (recebe as compras de hoje), futura ou já vencida. |
| **Compra no cartão** | Uma compra à vista ou parcelada; cada parcela é um lançamento de despesa no crédito na data de vencimento da fatura dela (a linha diz a data da compra). A primeira fatura nunca fecha antes da compra. |
| **Antecipar** | Trazer as parcelas que ainda não venceram para a fatura aberta. |
| **Transferência** | Dinheiro que muda de conta (saque, depósito, entre contas). Não é despesa nem receita. |
| **Carteira** | O banco do tipo dinheiro em espécie: para onde vai o saque e de onde sai o que é pago em dinheiro. |
| **Operação** | Um movimento de investimento: aplicação, resgate ou rendimento. |
| **Posição** | O quanto se tem de um ativo numa data, calculado pelas operações (custo médio). |
| **Banco principal** | O banco sugerido em novos lançamentos. Só um por cofre. |
| **Junção** | Excluir um banco ou categoria em uso movendo os lançamentos para outro, sem mudar totais. |
| **Revisão** | Número que aumenta a cada gravação no cofre; evita que duas janelas sobrescrevam uma à outra. |
| **Backup** | Cópia do cofre: automática (arquivo `.db`, na pasta de backups) ou manual (arquivo `.json`, baixado pelo app). |
| **Pasta de dados** | Onde ficam cofres, backups, cache e logs (`%LOCALAPPDATA%\Lume` no Windows, `~/Library/Application Support/Lume` no macOS). |
