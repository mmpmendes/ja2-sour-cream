// Display strings only. Protocol messages, filenames, account IDs and engine
// resource version never depend on the selected interface language.
export const localeKey = 'sour-cream-ui-language-v1';
export function selectLanguage(explicit, saved, preferred = []) {
    if (explicit === 'pt-PT' || explicit === 'en') return explicit;
    if (saved === 'pt-PT' || saved === 'en') return saved;
    for (const tag of preferred) {
        const lang = String(tag).toLowerCase().split('-')[0];
        if (lang === 'pt') return 'pt-PT';
        if (lang === 'en') return 'en';
    }
    return 'en';
}
function browserLanguage() {
    let explicit=null, saved=null;
    try { explicit=new URL(location.href).searchParams.get('lang'); } catch { /* Node tests */ }
    try { saved=localStorage.getItem(localeKey); } catch { /* Storage blocked */ }
    return selectLanguage(explicit,saved,globalThis.navigator?.languages || []);
}
export const uiLanguage = browserLanguage();
const pt = {
    'Jagged Alliance 2 | Local browser preview':'Jagged Alliance 2 | Jogo local no navegador',
    'Jagged Alliance 2 | Private game server':'Jagged Alliance 2 | Servidor de jogo privado',
    'Jagged Alliance 2 | Field identification':'Jagged Alliance 2 | Identificação',
    'ARULCO FIELD COMMAND / WEB OPERATIONS':'CENTRO DE OPERAÇÕES DE ARULCO / OPERAÇÕES WEB',
    'ARULCO FIELD COMMAND':'CENTRO DE OPERAÇÕES DE ARULCO',
    'CODENAME: SOUR CREAM':'NOME DE CÓDIGO: SOUR CREAM',
    'Local browser preview. Saves are stored on this browser and site, not uploaded.':'Jogo local. As gravações ficam neste navegador, sem envio para o servidor.',
    '01 / OPERATIONS':'01 / OPERAÇÕES',
    'HQ':'QG',
    'ARULCO / SECTOR GRID':'ARULCO / MAPA DE SETORES',
    'FIELD OPERATIONS':'OPERAÇÕES NO TERRENO',
    'Deploy to Arulco':'Iniciar missão em Arulco',
    'Only files inside the selected game’s':'Só são lidos os ficheiros da pasta',
    'folder are read. They are never uploaded.':'do jogo selecionado. Nunca são enviados.',
    'Verify server game data':'Verificar dados do jogo no servidor',
    'Automatically load cached server data':'Carregar automaticamente os dados do servidor em cache',
    'Server game data is ready. Select Play to start.':'Dados do jogo no servidor prontos. Seleciona Jogar para começar.',
    'Use server game data':'Usar dados do jogo no servidor',
    'Play':'Jogar',
    'Choose game data':'Escolher dados do jogo',
    'Choose folder':'Escolher pasta',
    'Choose file':'Escolher ficheiro',
    'Choose files':'Escolher ficheiros',
    'No folder selected':'Nenhuma pasta selecionada',
    'No file selected':'Nenhum ficheiro selecionado',

    'Game download progress':'Progresso da transferência do jogo',
    'TRANSFER / MISSION DATA':'TRANSFERÊNCIA / DADOS DA MISSÃO',
    'LINK':'LIGAÇÃO',
    'Game data loaded':'Dados do jogo carregados',
    'Cancel download':'Cancelar transferência',
    'Try again':'Tentar novamente',
    'Operations support':'Apoio às operações',
    'Status':'Estado',
    '02 / FIELD LOG':'02 / REGISTO DE OPERAÇÕES',
    'COMMS':'COMUNICAÇÕES',
    'Loading engine…':'A carregar o motor…',
    'Server save synchronization':'Sincronização de gravações com o servidor',
    'Retry save synchronization':'Repetir sincronização',
    'Retry saving to this browser':'Tentar gravar novamente neste navegador',
    'Portable save backups':'Cópias de segurança das gravações',
    '03 / CAMPAIGN DOSSIERS':'03 / DOSSIERS DE CAMPANHA',
    'ARCHIVE':'ARQUIVO',
    'Checking local campaign files…':'A verificar os ficheiros das campanhas locais…',
    'Recent campaign files':'Gravações recentes',
    'Save to continue on Android or desktop':'Gravação para continuar no Android ou no PC',
    'Export selected save (.sav)':'Exportar gravação selecionada (.sav)',
    'Export saves (.scsaves)':'Exportar gravações (.scsaves)',
    'Import a save (.sav) or backup (.scsaves) before Play':'Importar uma gravação (.sav) ou cópia de segurança (.scsaves) antes de jogar',
    'Account':'Conta',
    'PERSONNEL / IDENTITY':'PESSOAL / IDENTIDADE',
    'Manage users':'Gerir utilizadores',
    "Security audit":"Auditoria de segurança",
    "Actor":"Autor",
    "Target":"Alvo",
    "Source":"Origem",
    "Recent events (UTC). Identifiers are pseudonymous; repeated limited requests are sampled.":"Eventos recentes (UTC). Os identificadores são pseudónimos; pedidos limitados repetidos são registados por amostragem.",
    "Load security events":"Carregar eventos de segurança",
    "Loading security events…":"A carregar eventos de segurança…",
    "Recent security events loaded.":"Eventos recentes de segurança carregados.",
    "No security events yet.":"Ainda não há eventos de segurança.",
    "Could not load security events.":"Não foi possível carregar os eventos de segurança.",
    "login":"Início de sessão",
    "logout":"Fim de sessão",
    "sessions-revoked":"Sessões revogadas",
    "account-created":"Conta criada",
    "account-password-changed":"Palavra-passe alterada",
    "account-enabled":"Conta ativada",
    "account-disabled":"Conta desativada",
    "owner-credentials-changed":"Credenciais do administrador alteradas",
    "device-registered":"Dispositivo registado",
    "device-revoked":"Dispositivo revogado",
    "success":"Sucesso",
    "limited":"Limitado",
    "origin-refused":"Origem recusada",
    "invalid":"Inválido",
    "credentials-refused":"Credenciais recusadas",
    "account-mismatch":"Conta diferente",
    'Sign in again':'Autenticar novamente',
    'Sign out':'Terminar sessão',
    'Sign out all sessions':'Terminar todas as sessões',
    'Settings':'Definições',
    '04 / EQUIPMENT':'04 / EQUIPAMENTO',
    'SETUP':'CONFIGURAÇÃO',
    'Game interface language':'Idioma da interface do jogo',
    'Original game language':'Idioma original do jogo',
    'Portuguese interface requires the English game edition. Original voices and artwork are unchanged.':'A interface em português requer a edição inglesa do jogo. As vozes e imagens originais não são alteradas.',
    'Autosave on the strategic map':'Gravação automática no mapa estratégico',
    'Off':'Desativado',
    'Every minute':'A cada minuto',
    'Every 5 minutes':'A cada 5 minutos',
    'Every 10 minutes':'A cada 10 minutos',
    'Game data cache':'Cache dos dados do jogo',
    'Keep game data on this browser':'Manter os dados do jogo neste navegador',
    'Clear game cache (keep saves)':'Limpar a cache do jogo (manter gravações)',
    'Use only on a trusted device. Uncheck to load without using or writing the cache.':'Utiliza apenas num dispositivo de confiança. Desmarca para carregar sem usar nem escrever na cache.',
    'Optional local WebM cutscenes':'Vídeos WebM locais (opcionais)',
    'Manage Android devices':'Gerir dispositivos Android',
    'Game screen and controls':'Ecrã de jogo e controlos',
    'ARULCO / FIELD VIEW':'ARULCO / VISTA DE CAMPO',
    'Save status':'Estado das gravações',
    'Game controls':'Comandos do jogo',
    'Installed build':'Build instalada',
    'Hide game controls':'Ocultar comandos do jogo',
    'Show game controls':'Mostrar comandos do jogo',
    'Fullscreen':'Ecrã inteiro',
    'Exit fullscreen':'Sair do ecrã inteiro',
    'Return to command':'Regressar ao comando',
    'Game screen':'Ecrã do jogo',
    'Game cutscene':'Vídeo do jogo',
    'Skip cutscene':'Ignorar vídeo',
    'Android devices':'Dispositivos Android',
    'In the Android app, enter your private HTTPS server origin and a device token. Only generate tokens for devices you own. You can revoke access here.':'Na aplicação Android, introduz o endereço HTTPS do servidor privado e um token de dispositivo. Gera tokens apenas para os teus dispositivos. Podes revogar o acesso aqui.',
    'Server origin':'Endereço do servidor',
    'Device name':'Nome do dispositivo',
    'Generate device token':'Gerar token do dispositivo',
    'This token is only shown now. Paste it into the Android app. Closing or leaving this page clears the display.':'Este token só é apresentado agora. Cola-o na aplicação Android. Ao fechar ou sair desta página, deixa de ser apresentado.',
    'One-time display of device token':'Token do dispositivo (apresentado uma única vez)',
    'Copy token':'Copiar token',
    'Registered Android devices':'Dispositivos Android registados',
    'Refresh list':'Atualizar lista',
    'Close':'Fechar',
    'Confirm field identity':'Confirmar identidade',
    'Your local campaign is still open. Sign in as the same user to resume server synchronization.':'A tua campanha local continua aberta. Autentica-te com o mesmo utilizador para retomar a sincronização.',
    'Username':'Nome de utilizador',
    'Password':'Palavra-passe',
    'Keep me signed in for 30 days':'Manter sessão iniciada durante 30 dias',
    'Resume connection':'Retomar ligação',
    'Keep playing locally':'Continuar a jogar localmente',
    'Personnel records':'Registo de pessoal',
    'New username':'Novo nome de utilizador',
    'Initial password (at least 12 characters)':'Palavra-passe inicial (mínimo de 12 caracteres)',
    'Create user':'Criar utilizador',
    'FIELD COMMAND':'COMANDO DE CAMPO',
    'CODENAME: SOUR CREAM / PRIVATE & LOCAL WEB':'NOME DE CÓDIGO: SOUR CREAM / WEB PRIVADA E LOCAL',
    'Language':'Idioma',
    'Secure field terminal':'Terminal de campo seguro',
    'SECURE FIELD TERMINAL':'TERMINAL DE CAMPO SEGURO',
    'Identify yourself':'Identifica-te',
    'Authorized personnel only.':'Apenas pessoal autorizado.',
    'Access command':'Aceder ao comando',
    'Verifying credentials…':'A verificar as credenciais…',
    'Too many attempts. Try again in a minute.':'Demasiadas tentativas. Tenta novamente daqui a um minuto.',
    'Secure origin required. Contact the server operator.':'É necessário um endereço seguro. Contacta o administrador do servidor.',
    'Sign-in failed. Check your credentials.':'Falha ao iniciar sessão. Verifica as credenciais.',
    'Private game server. Saves are stored locally first and synchronized with your private server.':'Servidor de jogo privado. As gravações são guardadas localmente e sincronizadas com o servidor.',
    'Load game data from the private server, or select a local Data folder. Original game data selected locally is never uploaded.':'Carrega os dados do servidor privado ou seleciona uma pasta Data local. Os dados originais selecionados localmente nunca são enviados.',
    'Game cache enabled on this browser. The browser may reclaim storage.':'Cache do jogo ativa neste navegador. O navegador pode recuperar espaço de armazenamento.',
    'Compatible game cache enabled. The browser may reclaim storage.':'Cache compatível do jogo ativa. O navegador pode recuperar espaço de armazenamento.',
    'Cache not used or written for this load. Existing cache stays until cleared.':'A cache não é utilizada nem escrita neste carregamento. A cache existente mantém-se até ser limpa.',
    'Game cache unavailable or busy. Loading directly from the server.':'Cache indisponível ou ocupada. A carregar diretamente do servidor.',
    'Could not write game cache (storage may be full). Loading directly when needed.':'Não foi possível escrever na cache (armazenamento possivelmente cheio). A carregar diretamente quando necessário.',
    'Another account is signed in. Return to command? Unsaved game progress will be lost.':'Outra conta tem sessão iniciada. Regressar ao comando? O progresso que não foi guardado será perdido.',
    'Sign in as the account that opened this game.':'Autentica-te com a conta que iniciou este jogo.',
    'Too many attempts. Try later.':'Demasiadas tentativas. Tenta mais tarde.',
    'Could not sign in.':'Não foi possível iniciar sessão.',
    'Session restored.':'Sessão restabelecida.',
    'Connection unavailable. Retry.':'Ligação indisponível. Tenta novamente.',
    'Return to command and finish saving before signing out.':'Regressa ao comando e termina as gravações antes de terminar sessão.',
    'Sign out all browser sessions for this account?':'Terminar todas as sessões de navegador desta conta?',
    'Could not sign out. Retry.':'Não foi possível terminar sessão. Tenta novamente.',
    'That username already exists.':'Esse nome de utilizador já existe.',
    'User limit reached.':'Limite de utilizadores atingido.',
    'Could not complete the request.':'Não foi possível concluir o pedido.',
    'Administrator':'Administrador',
    'Personnel':'Utilizador',
    'Active':'Ativo',
    'Disabled':'Desativado',
    'Disable':'Desativar',
    'Enable':'Ativar',
    'New password':'Nova palavra-passe',
    'Reset password':'Redefinir palavra-passe',
    'Password reset. Sessions revoked.':'Palavra-passe redefinida. Sessões revogadas.',
    'User created.':'Utilizador criado.',
    'Preparing':'A preparar',
    'Checking cached data':'A verificar dados em cache',
    'Downloading':'A transferir',
    'Verifying':'A verificar',
    'Saving game cache':'A guardar na cache do jogo',
    'Loading game data':'A carregar os dados do jogo',
    'Ready to play':'Pronto para jogar',
    'Server game data verified. Select Play to start.':'Dados do jogo no servidor verificados. Seleciona Jogar para começar.',
    'Download canceled.':'Transferência cancelada.',
    'Download failed.':'Falha na transferência.',
    'Could not load game data.':'Não foi possível carregar os dados do jogo.',
    'Game cache cleared. Your saves have not been changed.':'Cache do jogo limpa. As tuas gravações não foram alteradas.',
    'Saves: check log':'Gravações: verifica o registo',
    'Saves: working':'Gravações: em processamento',
    'Save status.':'Estado das gravações.',
    'Open field log.':'Abrir registo de operações.',
    'Save transfer is not available during play.':'A transferência de gravações não está disponível durante o jogo.',
    'A local save changed during synchronization. Nothing was replaced.':'Uma gravação local mudou durante a sincronização. Nada foi substituído.',
    'Synchronizing saves…':'A sincronizar gravações…',
    'Save conflict: both versions were kept. Reopen the launcher if playing, then choose the version in Load Game.':'Conflito de gravações: ambas as versões foram mantidas. Se estiveres a jogar, regressa ao launcher e escolhe a versão no menu de carregar jogo.',
    'Newer or additional server saves are available. Reopen the launcher to load them.':'Existem gravações mais recentes ou adicionais no servidor. Regressa ao launcher para as carregar.',
    'Some local saves are outside the server name or size limits.':'Algumas gravações locais excedem os limites de nome ou tamanho do servidor.',
    'Saves are synchronized with the server.':'Gravações sincronizadas com o servidor.',
    'Synchronization failed.':'Falha na sincronização.',
    'Offline. Saves kept locally and will synchronize when online.':'Sem ligação. As gravações foram guardadas localmente e serão sincronizadas quando recuperares a ligação.',
    'No campaign files yet. Begin a new game.':'Ainda não existem gravações de campanha. Inicia um novo jogo.',
    'Campaign files unavailable.':'Ficheiros de campanha indisponíveis.',
    'This save no longer exists.':'Esta gravação já não existe.',
    'This save is unsupported or exceeds the size limit.':'Esta gravação não é suportada ou excede o limite de tamanho.',
    'Save download started. Import the .sav on Android or desktop.':'Transferência da gravação iniciada. Importa o ficheiro .sav no Android ou no PC.',
    'The saves contain an unsupported file or exceed the backup size limit.':'As gravações incluem um ficheiro não suportado ou excedem o limite da cópia de segurança.',
    'Checking the selected file…':'A verificar o ficheiro selecionado…',
    'Existing saves have the same names. Nothing was replaced. Rename the file or import into a clean browser profile.':'Já existem gravações com os mesmos nomes. Nada foi substituído. Muda o nome do ficheiro ou importa-o num perfil de navegador limpo.',
    'A save with that name already exists.':'Já existe uma gravação com esse nome.',
    'Browser save storage is unavailable or in use in another tab. This session is temporary.':'O armazenamento de gravações do navegador está indisponível ou em uso noutra aba. Esta sessão é temporária.',
    'Browser save storage is ready.':'Armazenamento de gravações do navegador pronto.',
    'Could not open browser save storage. This session is temporary.':'Não foi possível abrir o armazenamento de gravações. Esta sessão é temporária.',
    'Saving to this browser…':'A guardar neste navegador…',
    'Local save failed. Freeing game cache and retrying…':'Falhou a gravação local. A libertar espaço da cache e a tentar novamente…',
    'Game cache cleared to recover space for your saves.':'Cache limpa para recuperar espaço para as tuas gravações.',
    'Save not stored in this browser. Keep this tab open and retry.':'A gravação não foi guardada neste navegador. Mantém esta aba aberta e tenta novamente.',
    'Saved in this browser.':'Guardado neste navegador.',
    'Could not start the game.':'Não foi possível iniciar o jogo.',
    'Press Play or Skip cutscene to continue.':'Seleciona Reproduzir ou Ignorar vídeo para continuar.',
    'The engine build is missing its externalized resources. Use the local preview build.':'Faltam recursos externos ao motor compilado. Utiliza a versão Web preparada para pré-visualização.',
    'This browser does not support selecting a directory. Try Chromium on a desktop.':'Este navegador não suporta selecionar uma pasta. Experimenta o Chromium num PC.',
    'Use server game data or choose the local Data folder.':'Usa os dados do jogo no servidor ou seleciona a pasta Data local.',
    'Choose the installed game directory or its Data folder.':'Seleciona a pasta de instalação do jogo ou a respetiva pasta Data.',
    'Saved for this tab only. Closing or reloading it will lose this save.':'Guardado apenas nesta aba. Fechar ou recarregar vai perder esta gravação.',
    'Autosave failed. Try saving manually.':'A gravação automática falhou. Tenta gravar manualmente.',
    'The engine stopped. Reload this page to try again.':'O motor parou. Recarrega esta página para tentar novamente.',
    'Reading local files…':'A ler os ficheiros locais…',
    'Could not read the selected game folder.':'Não foi possível ler a pasta do jogo selecionada.',
    'Starting the engine…':'A iniciar o motor…',
    'Starting the game…':'A iniciar o jogo…',
    'The engine could not start. Reload and verify the original game data.':'O motor não conseguiu arrancar. Recarrega a página e verifica os dados originais do jogo.',
    'Game started.':'Jogo iniciado.',
    'Engine started. Progress since the last browser save can be lost when leaving.':'Motor iniciado. Ao sair, podes perder o progresso desde a última gravação no navegador.',
    'Engine started. Closing or reloading this tab discards this session and its saves.':'Motor iniciado. Fechar ou recarregar esta aba elimina esta sessão e as suas gravações.',
    'Could not start the engine. Check that you selected a complete JA2 Data folder, then reload.':'Não foi possível iniciar o motor. Confirma que selecionaste uma pasta Data completa do JA2 e recarrega a página.',
    'Restart? Progress since the last browser save will be lost.':'Reiniciar? O progresso desde a última gravação no navegador será perdido.',
    'Restart? Progress not stored in this browser will be lost.':'Reiniciar? O progresso não guardado neste navegador será perdido.',
    'Could not load the engine. Check that the local preview was built and served.':'Não foi possível carregar o motor. Confirma que a versão Web está compilada e disponível.',
    'Revoke':'Revogar',
    'Device access revoked.':'Acesso do dispositivo revogado.',
    'Working…':'A processar…',
    'Device management failed.':'Falha na gestão de dispositivos.',
    'Devices with access to your saves.':'Dispositivos com acesso às tuas gravações.',
    'No Android devices have access yet.':'Ainda nenhum dispositivo Android tem acesso.',
    'Enter a device name of up to 64 characters.':'Introduz um nome de dispositivo até 64 caracteres.',
    'Device added. Copy the token now: it will not be shown again.':'Dispositivo adicionado. Copia o token agora: não voltará a ser apresentado.',
    'Device added, but its token was cleared. Revoke it and generate a new token.':'Dispositivo adicionado, mas o token deixou de ser apresentado. Revoga-o e gera um novo.',
    'Token copied.':'Token copiado.',
    'Clipboard unavailable. The token is selected; copy it manually.':'Área de transferência indisponível. O token está selecionado; copia-o manualmente.',
    'Sign in as the server owner to manage Android devices.':'Autentica-te como administrador do servidor para gerir dispositivos Android.',
    'The server could not add this device. Check the device list and retry.':'O servidor não conseguiu adicionar este dispositivo. Verifica a lista e tenta novamente.',
    'Could not complete the device request. Refresh the list before trying again.':'Não foi possível concluir o pedido. Atualiza a lista e tenta novamente.',
    'Received invalid device information from the server.':'Informação de dispositivo inválida recebida do servidor.',
    'Received an invalid device list.':'Foi recebida uma lista de dispositivos inválida.',
    'Received duplicate device identifiers.':'Foram recebidos identificadores de dispositivo duplicados.',
    'The server did not return a valid token. Revoke the device and try again.':'O servidor não devolveu um token válido. Revoga o dispositivo e tenta novamente.',
    'The backup contains an invalid save filename.':'A cópia de segurança contém um nome de ficheiro de gravação inválido.',
    'The backup contains duplicate save filenames.':'A cópia de segurança contém nomes de ficheiro de gravação duplicados.',
    'A save is empty, incomplete or larger than 8 MiB.':'Uma gravação está vazia, incompleta ou tem mais de 8 MiB.',
    'The save file changed while being read.':'O ficheiro de gravação foi alterado durante a leitura.',
    'There are no saves to export.':'Não existem gravações para exportar.',
    'A backup supports at most 128 saves.':'Uma cópia de segurança suporta até 128 gravações.',
    'The saves exceed the 32 MiB backup limit.':'As gravações excedem o limite de 32 MiB da cópia de segurança.',
    'The backup index is too large.':'O índice da cópia de segurança é demasiado grande.',
    'The backup file size is invalid.':'O tamanho do ficheiro de cópia de segurança é inválido.',
    'Select a Sour Cream save backup.':'Seleciona uma cópia de segurança de gravações do Sour Cream.',
    'The backup index is invalid.':'O índice da cópia de segurança é inválido.',
    'The backup must contain between 1 and 128 saves.':'A cópia de segurança deve conter entre 1 e 128 gravações.',
    'The backup is truncated or has extra data.':'A cópia de segurança está incompleta ou contém dados adicionais.',
    'A save did not pass the backup integrity check.':'Uma gravação não passou a verificação de integridade da cópia de segurança.',
    'Invalid server save metadata.':'Metadados de gravação do servidor inválidos.',
    'Sign in to the private server and retry.':'Autentica-te no servidor privado e tenta novamente.',
    'The server save quota or size limit was reached.':'Foi atingido o limite de espaço ou tamanho de gravações no servidor.',
    'The save server is unavailable.':'O servidor de gravações está indisponível.',
    'Invalid server save list.':'Lista de gravações do servidor inválida.',
    'Duplicate server save metadata.':'Metadados de gravações do servidor duplicados.',
    'A server save changed during synchronization. Retry.':'Uma gravação do servidor mudou durante a sincronização. Tenta novamente.',
    'Invalid server save size.':'Tamanho de gravação do servidor inválido.',
    'The server save failed its integrity check.':'A gravação do servidor não passou a verificação de integridade.',
    'Unexpected server save acknowledgment.':'Confirmação de gravação do servidor inesperada.',
    'Local save names collide. Rename one and retry; nothing was replaced.':'Os nomes de gravações locais coincidem. Muda um dos nomes e tenta novamente; nada foi substituído.',
    'Could not preserve a separate conflict copy. The local save was not replaced.':'Não foi possível manter uma cópia separada do conflito. A gravação local não foi substituída.',
    'Can’t read this Android folder. Choose the JA2 folder from internal storage or an SD card.':'Não foi possível ler esta pasta Android. Seleciona a pasta JA2 no armazenamento interno ou num cartão SD.',
    'Choose a directory; one of its paths cannot be imported.':'Seleciona uma pasta; um dos seus caminhos não pode ser importado.',
    'Choose only one game directory.':'Seleciona apenas uma pasta de jogo.',
    'Some paths differ only in case or Unicode spelling.':'Alguns caminhos diferem apenas em maiúsculas/minúsculas ou na representação Unicode.',
    'The selected directory contains conflicting paths.':'A pasta selecionada contém caminhos em conflito.',
    'A file is also used as a directory.':'Um ficheiro também está a ser utilizado como pasta.',
    'This prototype cannot hold this directory in memory (limit: 1 GiB).':'Esta versão não consegue manter esta pasta em memória (limite: 1 GiB).',
    'The selected directory has too many files.':'A pasta selecionada contém demasiados ficheiros.',
    'No game archives found. Choose the installed JA2 folder or its Data folder.':'Não foram encontrados arquivos de jogo. Seleciona a pasta do JA2 instalado ou a respetiva pasta Data.',
    'Invalid server game manifest.':'Manifesto de dados do jogo no servidor inválido.',
    'Invalid server game file entry.':'Entrada de ficheiro de jogo no servidor inválida.',
    'Incorrect server game manifest size.':'Tamanho do manifesto de dados do jogo incorreto.',
    'Sign in to the private game server and retry.':'Autentica-te no servidor privado do jogo e tenta novamente.',
    'The game server could not deliver the requested data.':'O servidor de jogo não conseguiu entregar os dados pedidos.',
    'Game cache is in use.':'A cache do jogo está em uso.',
    'Game cache unavailable.':'Cache do jogo indisponível.',
    'Game cache unavailable or in use in another tab.':'Cache do jogo indisponível ou em uso noutra aba.',
    'Insufficient game cache space with save headroom.':'Espaço insuficiente para a cache, preservando a capacidade para gravações.',
    'Game cache transaction failed.':'Falha na operação da cache do jogo.',
    'Server sent more data than expected.':'O servidor enviou mais dados do que o esperado.',
    'Server download was incomplete.':'A transferência do servidor ficou incompleta.',
    'Server download failed its integrity check.':'Os dados transferidos não passaram a verificação de integridade.',
};

const prefixes = {
    'Could not clear game cache: ': 'Não foi possível limpar a cache do jogo: ',
    'Could not export save: ': 'Não foi possível exportar a gravação: ',
    'Could not export saves: ': 'Não foi possível exportar as gravações: ',
    'Could not import saves: ': 'Não foi possível importar as gravações: ',
    'Saves kept locally. ': 'Gravações guardadas localmente. ',
};
export function translate(value, locale) {
    if (locale !== 'pt-PT' || typeof value !== 'string') return value;
    if (Object.hasOwn(pt,value)) return pt[value];
    for (const [from,to] of Object.entries(prefixes)) {
        if (value.startsWith(from)) return to + translate(value.slice(from.length),locale);
    }
    let m;
    if ((m=value.match(/^(\d+) files selected$/))) return m[1]+' ficheiros selecionados';
    if ((m=value.match(/^Reading local files: (\d+) of (\d+)$/))) return 'A ler ficheiros locais: '+m[1]+' de '+m[2];
    if ((m=value.match(/^Ready: (\d+) files read locally\. Select Play to start\.$/))) return 'Pronto: '+m[1]+' ficheiros lidos localmente. Seleciona Jogar para começar.';
    if ((m=value.match(/^(\d+) campaign files? available · Choose Load Game after Play\.$/))) return m[1]+(m[1]==='1'?' gravação de campanha disponível':' gravações de campanha disponíveis')+' · Escolhe carregar jogo depois de Jogar.';
    if ((m=value.match(/^Backup download started: (\d+) save\(s\)\. Keep the file somewhere safe\.$/))) return 'Cópia de segurança iniciada: '+m[1]+(m[1]==='1'?' gravação':' gravações')+'. Guarda o ficheiro num local seguro.';
    if ((m=value.match(/^Imported (\d+) save\(s\) into this browser\. Use Load Game after Play\.$/))) return (m[1]==='1'?'Importada ':'Importadas ')+m[1]+(m[1]==='1'?' gravação':' gravações')+' para este navegador. Escolhe carregar jogo depois de Jogar.';
    if ((m=value.match(/^(\d+)% · ([\d.]+) of ([\d.]+) MB · (\d+)\/(\d+) files · ([\d.]+) MB cached · ([\d.]+) MB downloaded(?: · ([\d.]+) MB\/s · about (\d+) s if remaining data is downloaded)?$/))) {
        const n=v=>v.replace('.',',');
        return m[1]+'% · '+n(m[2])+' de '+n(m[3])+' MB · '+m[4]+'/'+m[5]+' ficheiros · '+n(m[6])+' MB em cache · '+n(m[7])+' MB transferidos'+(m[8]?' · '+n(m[8])+' MB/s · cerca de '+m[9]+' s se os restantes dados forem transferidos':'');
    }
    if ((m=value.match(/^Revoke access for “(.+)”\?$/))) return 'Revogar o acesso de «'+m[1]+'»?';
    if ((m=value.match(/^Revoke (.+)$/))) return 'Revogar '+m[1];
    if ((m=value.match(/^New password for (.+)$/))) return 'Nova palavra-passe para '+m[1];
    return value;
}

export const t = value => translate(value, uiLanguage);

const raw = new WeakMap();
export function setText(element,value) {
    raw.set(element,value);
    element.textContent=t(value);
}
export function rawText(element) {
    return raw.get(element) ?? element.textContent;
}
export function translateStatic(root=document.body) {
    if (uiLanguage==='en') return;
    document.documentElement.lang=uiLanguage;
    document.title=t(document.title);
    const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT,{
        acceptNode(node) {
            return node.parentElement?.closest('script,style,select[data-language-options]') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
        },
    });
    let node;
    while ((node=walker.nextNode())) {
        const normalized=node.data.trim().replace(/\s+/g,' ');
        if (!normalized) continue;
        const translated=t(normalized);
        if (translated!==normalized) node.data=node.data.replace(node.data.trim(),translated);
    }
    for (const element of root.querySelectorAll('[aria-label],[placeholder],[title]')) {
        for (const attr of ['aria-label','placeholder','title']) {
            if (element.hasAttribute(attr)) element.setAttribute(attr,t(element.getAttribute(attr)));
        }
    }
}
const fileDisplays=new WeakMap();
export function refreshFileInput(input) {
    const display=fileDisplays.get(input);
    if (!display) return;
    const files=input.files;
    if (!files?.length) {
        display.textContent=t(input.webkitdirectory?'No folder selected':'No file selected');
    } else if (input.webkitdirectory) {
        display.textContent=files[0].webkitRelativePath?.split('/')[0] || files[0].name;
    } else {
        display.textContent=files.length===1 ? files[0].name : t(files.length+' files selected');
    }
}
function decorateFileInputs() {
    // Browser-native "Choose File / No file chosen" labels are tied to the
    // browser's own language. Retain the real accessible input (including
    // keyboard focus), but provide localized visual labels for the launcher.
    for(const input of document.querySelectorAll('input[type="file"]')) {
        const wrapper=document.createElement('span');
        const button=document.createElement('span');
        const summary=document.createElement('span');
        wrapper.className='localized-file-control';
        button.className='localized-file-button';
        summary.className='localized-file-name';
        button.setAttribute('aria-hidden','true');
        summary.setAttribute('aria-hidden','true');
        button.textContent=t(input.webkitdirectory?'Choose folder':input.multiple?'Choose files':'Choose file');
        input.parentElement.insertBefore(wrapper,input);
        wrapper.append(button,summary,input);
        input.classList.add('localized-file-input');
        fileDisplays.set(input,summary);
        refreshFileInput(input);
        input.addEventListener('change',()=>queueMicrotask(()=>refreshFileInput(input)));
    }
}
export function initI18n(canChange = () => true) {
    translateStatic();
    decorateFileInputs();
    const picker=document.querySelector('#language-select');
    if (!picker) return;
    picker.value=uiLanguage;
    picker.addEventListener('change',()=>{
        if(!canChange()) { picker.value=uiLanguage; return; }
        const language=picker.value;
        if(!['en','pt-PT'].includes(language)) return;
        try { localStorage.setItem(localeKey,language); } catch { /* URL fallback */ }
        const url=new URL(location.href);
        url.searchParams.set('lang',language);
        location.replace(url.href);
    });
}
