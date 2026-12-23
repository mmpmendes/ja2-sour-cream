# Android — Arulco Field Command

Estado: proposta de implementação aprovada por Márcio em 23/12/2026, depois das traduções PT-PT do motor e Android, antes da validação física no Pixel. A versão Web já usa o Centro de Operações de Arulco. Este plano não altera o APK instalado nem os ficheiros do jogo.

## Identidade e objetivo

- Marca principal: JAGGED ALLIANCE 2; placa de identificação âmbar: **NOME DE CÓDIGO: SOUR CREAM** / **CODENAME: SOUR CREAM**. A referência é a designação de uma operação, não um produto concorrente. Preservar package ID, nome técnico do repositório, protocolo, formato do save e credenciais existentes. Nenhum recurso proprietário do jogo adicionado.
- Visual coeso com launcher Web: fundo carvão `#181713`, painel metal escuro `#292822`, moldura bronze `#8B7854`, texto marfim `#EEE6D4`, secundário `#B9B2A2`, âmbar `#E2B86E` e botões secundários aço azulado `#414B4B`, inspirados nos ecrãs estratégicos e menus do JA2; hierarquia tipo terminal, superfícies foscas, linhas duplas e etiquetas monoespaçadas só em cabeçalhos. Evitar cartões com arredondamentos excessivos e visual SaaS. Sem animações decorativas obrigatórias.
- A ação principal «Jogar» deve ser óbvia em texto, sem depender de reconhecer o ícone FAB; nenhum comportamento de arranque/sincronização novo sem teste equivalente.

## Layout proposto (native Android, sem WebView)

1. Cabeçalho compacto: inscrição Arulco Field Command, JAGGED ALLIANCE 2 e placa do nome de código; acesso a sincronização com texto e descrição acessível. Não colocar controlos em cima de texto em movimento nem tapar barras de sistema.
2. Navegação nativa existente (ViewPager2 + TabLayout) permanece: Dados/Operações, Definições, Jogo, Registos. Separadores adaptáveis/deslizáveis se necessário; ordem, seleção do separador e foco estáveis. Não esconder funções existentes.
3. Dados/Operações: estado factual dos dados e edição selecionada; ações Importar/Escolher pasta, cancelar e progresso durante importação; painel Dossiers de campanha para gravações privadas, importar/exportar e aviso legado. Nenhuma lista falsa de saves ou estado de conexão inferido.
4. Definições/Equipamento: resolução, escala e diagnóstico; seletor explícito do idioma da interface, preservando escolha da edição de dados. Controlos grandes/textos legíveis, scroll; nada de abreviar traduções para caber sem revisão.
5. Definições do jogo: títulos, descrições e opções do esquema de motor em cartões/painéis de estilo consistente, sem trocar os IDs, nomes internos ou valores das opções.
6. Registos/Comunicações: output monoespaçado, copiar registos existente, mensagens de erro/progresso com contexto, não incluir tokens ou passwords. Diálogos nativos seguem a paleta e o contraste, sem substituir o seletor de ficheiros do sistema.
7. Barra inferior de ação dedicada «Jogar» com estado habilitado/desabilitado derivado exatamente dos observables de importação e gravações existentes. Manter a lógica de pedir pasta quando falta, sincronizar antes de iniciar se aplicável e atualizar depois do motor terminar. Respeitar insets/teclado em retrato e horizontal; não sobrepor conteúdo.

## Implementação após tradução

- Basear novo branch de apresentação na versão PT-PT Android já validada; manter mudança visual separável. Android branch `android-enhancement` divergiu da Web: integrar apenas alterações necessárias e compatíveis do motor num PR próprio antes de testar idioma do jogo em Android. Não fazer merge massivo de web-enhancement.
- `res/values/{colors,styles,dimens}.xml`, drawables XML com estados pressionado/foco/desativado, layouts nativos e ajustes pequenos em LauncherActivity. Conservar IDs de ViewBinding; se um tipo de view mudar, validar todos os usos. Recursos EN e values-pt-rPT consistentes. Usar `sp`, alvos de toque de pelo menos 48dp, margens flexíveis, sem larguras fixas para botões de 200dp em filas estreitas. Evitar dependências externas; iconografia original ou desenho vetorial geométrico simples.
- Não converter as áreas de UI existente em páginas Web; não tocar no motor, saves, SAF, sync HTTP/SQLite, keystore, permissões nem paths durante redesign.

## Aceitação

- Compilação Android/recurso e verificação de paridade EN/PT-PT, testes existentes de importação e sincronização.
- Emulador Android: 360dp e 412dp em retrato, horizontal, fonte 1x e 1.3x (pelo menos); títulos sem corte nem texto sobreposto, contraste e foco; ação Jogar alcançável; todos os quatro separadores, estado de importação/cancelar, selector de língua, edição de dados, gravação e sync. Capturas de ecrã antes/depois sem dados ou credenciais reais.
- Emulador: jogo inicia a partir de dados locais licenciados e gravação de QA; sair regressa ao launcher sem perder configurações; não substituir APK normal do Pixel nem usar dados reais para fixtures. Confirmar que idioma do motor é independente do idioma dos ficheiros originais, e que o seletor só surge quando suportado.
- Pixel 8 físico: agrupar num único teste com APK QA independente, abrir/importar dados, diálogo e controles, rotacionar, multi-toque, uma gravação criada no próprio Pixel sincronizada para servidor QA e aberta em Web, reentrada e desconexão segura. Nenhuma credencial em screenshots/logs, nenhum save real apagado.
- PRs só com código, recursos originais nossos, testes e docs; checks Linux/MinGW/Android/lint e Web quando aplicável; macOS permanece desativado. Deploy só após validação e decisão de Márcio.

## Evidência do protótipo visual (23/12/2026)

- Variante x86_64 QA independente, API 37, com libs nativas já verificadas do PR #81: compilação de recursos/Kotlin/Java e APK local concluídas. Não é uma build do novo motor PT-PT.
- Ecrãs Dados/Opções/Jogo/Registos, seletor PT-PT e formulário de sincronização verificados com toque no emulador. Dados do jogo importados pela SAF, abertura do menu real e saída normal para o launcher. Após atualização da variante, dados e idioma continuaram selecionados.
- 360dp retrato e fonte 1,3; horizontal (800×360dp, fonte 1,3) com cabeçalho adaptável sem recriar a Activity, área de conteúdo de 142dp e botões fixos mínimos de 48dp. Parâmetros do emulador repostos. A UI de jogo não mudou.
- Paleta final inspirada no mapa estratégico e nos botões do jogo; texto/botões principais com contraste mínimo de 4,5:1. Fotos de execução permanecem locais, sem dados pessoais.
- Faltam CI com motor recompilado, integração do seletor de idioma do motor e validação física agrupada no Pixel. Não publicar nem instalar no dispositivo normal antes de validar.

Após integrar a localização comum do motor e o seletor independente:
- 18/18 testes JVM (localização, contratos de idioma, importação, sync, layout e contraste) passaram. Catálogos e glifos C++ também validados; 10 testes de resiliência CI verdes, com fallback sccache e mirror SDL3 do #87 portados para Android, sem desativar builds nativos.
- APK QA apenas de interface, com motor anterior: idioma PT-PT do jogo selecionável e preservado após reinício, edição inglesa continua selecionada; ao mudar para outra edição original, a escolha da interface do jogo é desativada com explicação, recuperando a preferência anterior ao voltar à edição inglesa. A preferência QA foi reposta no modo original para não iniciar este motor anterior com configuração nova.
- A build nativa Android integral, o lançamento do motor PT-PT neste APK e o teste real no Pixel ainda não estão validados. O APK de interface não pode ser tratado como release.
