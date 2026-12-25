# SC-12 — Sour Cream Web self-hosted
## Plano de implementação e critérios de aceitação

**Estado:** proposta para aprovação; não implementada nem instalada num servidor.
**Base:** web-enhancement sincronizada com upstream (#77); transferência de gravações individuais (.sav) proposta no PR #79. Confirmar a integração do #79 antes de iniciar código.
**Escopo:** instalação pessoal, privada, para uma cópia do jogo adquirida pelo proprietário. Não publicar nem empacotar os ficheiros originais, vídeos ou gravações em GitHub/registry. Acesso privado não é uma confirmação de direitos de redistribuição.

## 1. Objetivo

Abrir uma URL própria, escolher Continuar e jogar no Chrome sem voltar a iniciar sessão na loja, sem selecionar o diretório do jogo em cada sessão e sem copiar o progresso manualmente entre browsers. O proprietário coloca a sua instalação original no servidor uma única vez. Continuar a suportar o modo local atual e o intercâmbio .sav com Android.

A primeira visita de cada browser continua a necessitar de transferir os dados para executar WebAssembly; a cache evita transferências repetidas enquanto permanecer disponível. Não é streaming de vídeo: o motor corre no cliente. Firefox/Safari e Chrome Android são metas de compatibilidade posteriores à referência Chrome desktop.

## 2. Estado medido e limitações

- Pacote Web atual: oito ficheiros estáticos (HTML, CSS, JS, módulos, WASM e recursos do motor), aproximadamente 12 MB descomprimidos. Os dados originais não estão no pacote.
- Dados originais da instalação local usada no teste: 178 ficheiros, 902 176 064 bytes (~860 MiB), maior ficheiro ~221 MiB. Medição na bancada, não uma especificação universal.
- O importador Web atual copia Data para MEMFS (/ja2-local/data), com limite de 1 GiB. Uma cache OPFS ocupa disco, mas não elimina o uso de memória do motor. Evitar várias cópias completas dos dados em RAM; medir pico de memória sobretudo em dispositivos móveis.
- Os saves atuais vivem por origem no IDBFS (/ja2-profile/SavedGames). PR #79 acrescenta importação/exportação de .sav sem conversão, preservando também .scsaves.
- Android e Chrome já abriram uma campanha transferida nos dois sentidos. Atualização Android testada no emulador; não modificar a instalação real indiscriminadamente.

## 3. Arquitetura proposta

Um serviço Docker ASP.NET Core/.NET 10 Minimal API serve o launcher e o motor Web estático, API de dados e API de saves. Pode ficar atrás do reverse proxy HTTPS já existente (por exemplo Nginx/Caddy). Um único processo no servidor é suficiente; o motor não precisa de correr nele. O Dockerfile deve usar SDK/runtime da mesma versão suportada e fixar imagens para builds reproduzíveis. Não requer PostgreSQL ou Redis na primeira versão.

```
Browser autenticado
    | HTTPS / mesma origem
Reverse proxy / TLS / controlo de acesso
    |
sour-cream-web (static + API)
    |-- /app/wwwroot    motor compilado, incluído na imagem
    |-- /game/Data      ficheiros originais, bind mount só de leitura
    |-- /game/movies    WebM opcionais do proprietário, só de leitura
    |-- /state          manifestos, SQLite, saves e versões, volume RW
```

A primeira instalação será single-owner. Escolher previamente um mecanismo de acesso: VPN/rede privada e proxy autenticado com identidade fiável, ou sessão própria segura. Nunca aceitar identidade proveniente de headers arbitrários da Internet. A app deve arrancar em modo self-host apenas com autenticação configurada e recusar pedidos não autenticados, incluindo URL direta de assets e vídeos. Usar HTTPS fora de localhost para as APIs do browser; TLS do proxy; sem CORS aberto. O backend não precisa das credenciais GOG.

### Exemplo de configuração pretendida (não utilizável antes da implementação)

```yaml
services:
  sourcream:
    image: sour-cream-web:selfhost
    restart: unless-stopped
    ports:
      - "127.0.0.1:8085:8080"
    environment:
      SOURCREAM_MODE: selfhost
      SOURCREAM_GAME_PATH: /game/Data
      SOURCREAM_STATE_PATH: /state
    volumes:
      - ./original/Data:/game/Data:ro
      - ./movies:/game/movies:ro
      - sourcream-state:/state
volumes:
  sourcream-state:
```

Se o proxy correr noutra rede Docker, preferir uma rede privada partilhada sem publicar a porta no host; configurar a autenticação de forma explícita. A imagem não deve conter Data. Configuração e README devem explicar criação da pasta, UID/permissões, TLS, saúde e atualização. O comando final é `docker compose up -d --build` depois de configurado; preservar o volume state durante updates.

## 4. Fases e entregáveis

### SC12-01 — Loader remoto e servidor privado mínimo
- Introduzir opções independentes «Jogar a partir do servidor» e «Escolher dados locais». Não remover o modo atual.
- API GET /api/game/manifest retorna versão/formato, tamanho total, IDs opacos, caminhos relativos permitidos, comprimento e SHA-256 por ficheiro. Gerar uma vez por versão do diretório, de forma consistente. Alterações exigem novo manifest; bloquear dataset inconsistente.
- API GET /api/game/files/{id} entrega apenas entradas desse manifest. Sem paths fornecidos pelo browser, directory listing ou acesso a ficheiros fora de Data; validar symlinks, case/Unicode ambiguidades, duplicados, tamanho e hashes. Evitar zip integral e descompressão no cliente.
- Reutilizar importação para /ja2-local/data: validação central de paths, progressos em bytes e cancelamento. Transferir sequencialmente ou com concorrência pequena, sem construir um blob com todos os dados. Antes de Play, verificar completude e integridade; falha limpa e recomeça.
- **Ecrã de progresso inicial:** mostrar um painel dedicado e responsivo desde a consulta do manifesto até ao arranque do motor. Barra de progresso e percentagem calculadas pelos bytes efetivamente recebidos, indicação de MB transferidos/total, velocidade média, tempo restante estimado quando estável e ficheiros concluídos/total. Distinguir as fases «A preparar», «A descarregar», «A verificar», «A carregar dados» e «A iniciar o jogo» para não apresentar 100% como sinónimo de jogo pronto. Permitir cancelar, apresentar erro legível e tentar novamente sem bloquear o browser. Na fase 2, identificar explicitamente os bytes reutilizados da cache e os descarregados. Manter informação acessível (incluindo texto e estado anunciado por leitor de ecrã).
- Endpoint de health sem detalhes sensíveis; logs não registam caminhos do host, conteúdo ou saves. Teste com fixture sintética e com a cópia GOG local em ambiente privado.
- **Aceitação:** após início de sessão no próprio servidor, Chrome numa sessão nova abre o menu, inicia campanha e grava sem escolher pasta nem entrar na GOG; acesso não autorizado e tentativas de fuga do diretório rejeitados; sem mudança nos ficheiros originais; modo local continua a passar. Ecrã de progresso validado em ligação rápida e lenta, com atualização por bytes durante um ficheiro grande, cancelamento e retry após falha, e estado de inicialização até ao menu.

### SC12-02 — Cache de dados por versão (OPFS)
- Cache dos ficheiros originais por hash/versão de manifest na Origin Private File System, em streaming quando suportado; não confundir com MEMFS do motor. Índice de conclusão e limpeza de staging quando houver falha/cancelamento.
- Consultar quota disponível e pedir persistência de armazenamento quando apropriado; persistência não é garantida. Se OPFS/quota não disponível, oferecer modo remoto temporário ou pasta local. Só descarregar ficheiros ausentes/alterados.
- Separar cache de assets da persistência de saves; botão «Limpar dados do jogo em cache» não toca nas gravações. Não manter cache de assets através de proxy/CDN partilhado. Em computador partilhado, modo sem cache e remoção explícita no logout; autenticação continua necessária para usar a aplicação online.
- Usar cache como fonte do loader, sem carregar todas as cópias em memória ao mesmo tempo; medir RAM. Se necessário, estudar filesystem virtual/lazy-read com adaptação do motor, como trabalho separado; não prometer execução em qualquer telefone antes de medir.
- **Aceitação:** primeira sessão transfere os bytes necessários; reabertura na mesma origem/browser não transfere novamente os assets inalterados (medir requests e bytes); manifest alterado só atualiza ficheiros necessários; interrupção não compromete cache boa; quota reduzida não destrói saves; cache limpa recupera normalmente.

**Validação SC12-02 (Chrome Linux, Docker privado, 22-12-2026):** 178 ficheiros,
902 176 064 bytes de dados. Primeira sessão: 101 pedidos de ficheiros, 902 106 032 bytes
transferidos (ficheiros com hash idêntico já reutilizados), 3,939 s de preparação
na loopback. Novo processo Chrome, mesmo perfil: 0 pedidos e 0 bytes de assets,
902 176 064 bytes reutilizados, 1,506 s de preparação. Início de campanha,
save local, reabertura e regresso ao mapa comprovados; conteúdo do save preservado.
A árvore de processos desse Chrome isolado ocupava cerca de 2,12 GiB RSS numa
amostra durante a campanha (soma de RSS, pode incluir páginas partilhadas;
não é pico nem medida de RAM exclusiva). A cache reduz o tráfego, não a
memória necessária ao motor. Compatibilidade entre navegadores e dispositivos
continua para SC12-05. O servidor foi desligado após os ensaios.

### SC12-03 — Sincronização fiável das gravações Web
- Conservar IDBFS como cópia local de trabalho; ao concluir save, fazer sync local primeiro, depois enfileirar upload. UI indica «local», «a sincronizar», «no servidor», «conflito», «offline» ou erro. Retry com backoff; não depender exclusivamente de unload.
- API: GET /api/saves (metadados e revisões), GET /api/saves/{id} (bytes), PUT/POST /api/saves (criar/nova versão mediante revisão). Usar If-Match/ETag ou revisão como controlo otimista; validar extensão, basename, tamanho, hash, quota e proprietário; armazenar nomes sem os interpretar como caminhos. Single-owner inicialmente, modelo já separa user/slots por identidade.
- SQLite guarda save ID, nome, hash, timestamp do servidor, revisão e histórico. Na implementação inicial single-owner, os bytes são também BLOBs SQLite (até 8 MiB por save), para publicar metadados e conteúdo atomicamente na mesma transação e evitar inconsistência entre ficheiros e catálogo. Cinco revisões por slot, 128 slots e quota lógica 256 MiB; cópia consistente do volume com serviço parado.
- Autosaves do mesmo nome de dispositivos distintos não se sobrepõem: revisão/ID por campanha e dispositivo, conflito explícito. Nunca escolher só por relógio local. Em conflito guardar as duas versões, mostrar origem e horário; escolher manualmente, sem apagar automaticamente.
- Restaurar antes de Play ou após fechar campanha, nunca substituir ficheiro que o motor está a usar. Preserve export/import .sav e .scsaves já existentes. Writes autenticados, proteção CSRF (token/Origin), limites por utilizador e rate limit; downloads de saves no-store.
- **Aceitação:** Chrome A grava, fecha; Chrome B em perfil limpo retoma a mesma campanha sem importar ficheiro manualmente; sem rede é possível gravar localmente e sincronizar depois; alterações paralelas preservam ambas; logout/conta não pode aceder a saves de outra; backup e restauro verificados.

**Validação SC12-03 (Chrome Linux, Docker .NET 10, 22-12-2026):** execução
de campanha real, save enviado e confirmado byte a byte; reabertura com
zero downloads de assets; segunda gravação feita com a API de saves
inacessível, commit local e sincronização após reconexão; outro perfil Chrome
sem importação manual recebeu os dois saves e regressou ao mapa de Omerta.
Teste separado com dois perfis e dados sintéticos divergentes confirmou
ambas as versões no servidor, estado de conflito explícito, terceiro perfil
restaurou ambas sem duplicação após retry. A API passou testes de autenticação,
CSRF, SHA-256, precondições, concorrência, histórico e reinício. Teste Docker
recriou contentor e restaurou duas revisões num volume independente a partir
de backup tar com serviço parado. A versão Android não foi alterada nesta fase.

### SC12-04 — Android e sessões entre dispositivos
- Inicialmente manter solução .sav manual já validada, sem mexer na app Android atual. Depois acrescentar ligação opcional ao servidor em Settings/Data, usando autenticação adequada (token por dispositivo, armazenamento seguro, HTTPS). Revogação de dispositivo e sessão própria; não reutilizar passwords da loja.
- Puxar saves antes de Play e empurrar gravações após fecho ou conclusão do save mediante integração explícita do motor. Sem substituir ficheiros em jogo. Mesmo protocolo de revisão/conflitos da Web.
- Validar primeiro emulador, depois Pixel ARM64 numa única sessão; assinatura compatível para updates, sem desinstalar a app existente para contornar erros.
- **Aceitação:** PC Chrome → Pixel → PC continua o mesmo progresso, sincronização offline/reconexão e conflito testados; a opção local continua funcional.

**Validação SC12-04 (Android x86_64, 22-12-2026):** app em branch Android
`feat/android-private-sync`, commit `8b6872178866109112cc7b4165caba6e5c06ab5f`.
Oito testes Gradle passaram. A emissão do token pelo painel Web real foi
confirmada na API .NET10: apenas acesso aos saves; revogação e reinício
testados. O emulador recebeu dois saves reais do Chrome, carregou Omerta A9
e criou `AndroidServerQA`. Com ligação cortada saiu normalmente para o
launcher, que informou falha de sync sem perder o save. Restabelecida a rede,
Retry enviou 409 391 bytes; Chrome num perfil limpo restaurou o mesmo SHA-256
`597dd00785942d38bf2f8bee78dfb2ced5c39ea748ab5920f779f3410c67a04b`.
A gravação de Android apareceu em primeiro lugar no menu de Load Game e o
Chrome retomou o mapa. A app QA do emulador foi desconectada e a ligação
ADB de teste removida. A app regular não foi modificada.

**Validação física Pixel 8 (ARM64):** atualização com a mesma chave da
aplicação de QA isolada (`io.github.ja2stracciatella.upstreamqa`), sem
desinstalar e sem alterar a aplicação principal. Os dois saves QA anteriores
mantiveram SHA-256 idêntico, e Data continuou selecionada. O Pixel recebeu
os três saves do servidor (dois Web e AndroidServerQA), enviou os seus saves
QA existentes e abriu efetivamente SelfHostQA no mapa estratégico de Omerta
A9, Dia 1 01:00, $45 000. Teste por USB/loopback com token descartável;
o caminho offline e criação de um save novo seguido de carga no Chrome
foram comprovados no emulador. HTTPS em produção não foi configurado no Pixel;
o proxy HTTPS privado foi testado separadamente na bancada.

### SC12-05 — Docker, compatibilidade e entrega
- Dockerfile multi-stage para criar/empacotar motor e backend; Compose de exemplo e .env.example sem segredos; volumes originais RO e state RW. Executar como non-root, rede restrita; backup/restore e rollback de versão documentados. Atualizar o motor sem reenviar assets nem apagar saves.
- Servir WASM com MIME application/wasm; HTTPS e headers adequados; se futura build usar threads, validar COOP/COEP e subsistemas antes de ativar. Sem deploy externo automático.
- Matriz: Chrome PC referência (jogar real, áudio, teclado, saves, vídeo inicial); Chrome Pixel em seguida para Web opcional; Firefox e Safari recentes só após medição (WASM, OPFS, quota, áudio, vídeo, touch e orientação). Android nativo continua prioridade em móvel; tamanho dos dados pode limitar browsers.
- E2E real em deployment Docker de teste isolado; inicialização com cache fria/quente, atualização do jogo, retorno após reinício do container, falha de rede, upload concorrente, segurança (sem credenciais/exposição, path traversal, CSRF, limites, ficheiro corrupto). Logs e testes não contêm os dados originais.
- **Aceitação:** instalar a partir de Compose e pasta local; abrir URL HTTPS, autenticação privada e jogar. Atualização preserva estado, rollback e restauro recuperam a campanha. Publicação de instância real exige escolha explícita do proprietário e validação de acesso.

## 5. Metas de desempenho e métricas

- 1.ª visita: volume observado ~902 MB; ideal teórico a 100 Mbps ~72 s, a 30 Mbps ~4 min, sem protocolo/I/O. Mostrar progresso e tamanho previsto. A ligação do servidor e do cliente limitam a transferência.
- Visita seguinte: zero bytes dos assets inalterados após validada a cache; ainda há manifest/launcher e leitura disk→MEMFS. Medir tempo para chegar ao menu, pico de memória e tempo de transferência; não prometer tempo fixo.
- Saves: testar com tamanhos reais (~0,4 MB na campanha de teste); limites per-file e por conta, contagem do histórico, escrita atómica e recuperação após container reiniciado.

## 6. Dependências, exclusões e sequência de PRs

Começar com #79 integrado e verde. PRs pequenos: (1) loader remoto+servidor mínimo; (2) cache; (3) API de saves+sincronização Web; (4) Android; (5) deployment e compatibilidade. Cada PR traz testes e guia de uso, sem misturar game data, saves ou vídeos. Sem merge automático de código não validado. Não tocar na produção nem credenciais existentes. Não adicionar multiplayer, contas públicas, distribuição do jogo, DRM, streaming remoto ou PWA offline na primeira versão.

**Recomendação:** executar SC12-01 antes de qualquer API de saves. Se o único objetivo for jogar remotamente sem transferir os assets para o cliente, uma sessão de desktop remoto no browser seria alternativa, mas necessita processamento e streaming de vídeo no servidor; não é a arquitetura escolhida.

**Validação de empacotamento e compatibilidade (22-12-2026):** a entrega
privada usa um pacote local de motor Web compilado + fonte do pequeno servidor
.NET e Compose, para que o servidor final só precise de Docker em vez de
recompilar Emscripten/Rust. Todos os ficheiros são selecionados por lista
fechada e verificados com SHA-256, sem originais, saves nem credenciais.
O pacote extraído foi efetivamente compilado e iniciado com Nginx HTTPS
loopback (certificado de teste confiado pelo cliente, autenticação,
Origin, token limitado a saves e revogação validados).

| Browser de QA Linux | Preparação primeira sessão | Reabertura | Bytes originais transferidos na segunda sessão |
| --- | ---: | ---: | ---: |
| Chrome no PC | 3,46 s | 1,39 s | 0 |
| Firefox 146 Playwright | 4,41 s | 3,57 s | 0 |
| WebKit 26 Playwright (Docker Ubuntu) | 8,41 s | 1,89 s | 0 |

A alternativa IndexedDB usa uma base própria de blobs verificados por hash
quando OPFS não está disponível. O WebKit em Linux abriu o menu e confirmou
persistência e cache; não é certificação de Safari físico. O teste de
regressão simula também falha de gravação local e confirma recuperação após
limpar apenas a cache reconstruível. O guia está em
`deploy/selfhost/INSTALL-PT.md`.

**SC-12 — instalação a partir do Git (23-12-2026):** a configuração
`compose.yaml` da raiz compila o motor WASM e a API na mesma imagem, deixando
originais, credenciais e estado fora do build. O utilizador validou a instalação
anterior no seu Chrome; o novo fluxo foi validado na bancada com o Docker
clássico (sem Buildx), uma segunda compilação inteiramente em cache e o Chrome
real a chegar ao menu através de 178 ficheiros originais montados em leitura.
O teste de migração do Compose anterior para o novo confirmou a mesma porta,
autenticação e volume; duas revisões sintéticas de um save sobreviveram à
migração, recriação e backup/restauro. Os 23 testes Node passaram. O deploy
existente não foi alterado. O proxy permanece responsabilidade do operador.

**SC-12 — fase 2 de segurança (25-12-2026):** a autenticação Web tem
orçamentos temporários por origem e par origem/conta, atraso progressivo
limitado por conta e concorrência limitada. O proxy só pode fornecer IP
de cliente se explicitamente configurado como conector Cloudflare privado.
A auditoria SQLite retém eventos pseudónimos e tem consulta exclusiva do
administrador no painel PT-PT/EN, sem dados de jogo ou credenciais.
Validado em loopback com .NET 10.0.16, contas e arquivos sintéticos: rejeição de
cabeçalhos forjados, normalização, concorrência, expiração e reinício,
retenção (idade e número de eventos), API Android, saves e sessões existentes;
Chrome desktop e viewport móvel PT-PT; imagem Docker não-root e teste de
recriação/backup/restauro de volume. O scanner NuGet não encontrou
dependências vulneráveis nas fontes consultadas. Sem acessos à produção
ou ao túnel real; a configuração de proxy permanece opcional e por validar
pelo operador. Ver [guia de instalação](../deploy/selfhost/INSTALL-PT.md).
