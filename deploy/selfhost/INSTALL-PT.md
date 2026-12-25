# Sour Cream: instalar o servidor privado (Web + Android)

Este servidor permite jogar Jagged Alliance 2 no navegador com a tua própria
cópia do jogo. O motor corre no navegador; o servidor entrega os ficheiros
originais, mantém as gravações numa base de dados SQLite e permite continuar
uma campanha noutro navegador ou na aplicação Android compatível.

## Instalação diretamente do Git (recomendada)

Com Docker Compose, o build da raiz compila o motor Web e a API na mesma
imagem. Não precisas de instalar Rust ou CMake no anfitrião, nem de preparar
ou copiar o site. A construção não recebe os dados originais do jogo.

1. Clona e seleciona `web-enhancement`. Mantém a pasta Data e o ficheiro de
   palavra-passe fora do checkout, como nos passos 3 e 4 abaixo. Confirma que
   a cópia GOG contém todos os arquivos SLF, incluindo `Data.slf`,
   `BattleSNDS.slf`, `Bigitems.slf` e `Intro.slf`.
2. Copia `deploy/selfhost/.env.source.example` para `.env` na raiz e adapta
   os caminhos absolutos. Para uma instalação existente podes reutilizar o
   `server.env` privado: `ln -s "$HOME/sourcream/private/server.env" .env`
   (apenas se `.env` ainda não existir). `SOURCREAM_SITE_DIR` já não é necessário.
3. A partir da raiz do repositório, executa:

```bash
docker compose build
docker compose up -d
docker compose ps
curl -i http://127.0.0.1:8085/healthz
```

A primeira compilação demora mais; a imagem de ferramentas fica em cache.
`SC_WEB_JOBS` permite ajustar o paralelismo (por omissão 1). O nome do projeto
continua a ser `sourcream`, preservando o volume `sourcream_sourcream-state`
numa migração da instalação documentada abaixo. Não uses `down -v`.
Para atualizar, faz backup das gravações, `git pull --ff-only` e repete os
dois comandos. Para recuar, volta ao commit anterior e volta a compilar, ou
usa a imagem/pacote anterior sem alterar o volume (confirma compatibilidade
da base de dados antes de recuar). O proxy HTTPS continua separado.

Os passos seguintes documentam a opção de utilizar o pacote Web pré-compilado.

## 1. O que precisas

- Um servidor Linux com Docker e o plugin Docker Compose:
  `docker --version` e `docker compose version`.
- Uma cópia adquirida do jogo, com a pasta **Data** já instalada/extraída.
  Não precisas de instalar a loja nem guardar credenciais GOG no servidor.
- O pacote privado `sour-cream-selfhost-<commit>.tar.gz` da versão que pretendes
  instalar. Contém o motor Web compilado, o launcher, a API .NET e os ficheiros
  de instalação. **Não inclui os ficheiros originais do jogo, vídeos,
  credenciais ou gravações.** Não publiques o pacote nem os dados do jogo.
- Uma origem HTTPS privada para acesso remoto. Para testar no próprio servidor,
  basta HTTP em localhost. Preferir uma rede privada/VPN e um reverse proxy
  HTTPS com certificado normalmente confiável pelo navegador e pelo Android.

## 2. Preparar diretórios e extrair a aplicação

Copia o pacote privado para o servidor (por exemplo, via `scp`). No servidor, usando a conta com acesso ao Docker:

```bash
base="$HOME/sourcream"
mkdir -p "$base/releases" "$base/private" "$base/original/Data" "$base/backups"
chmod 700 "$base/private" "$base/backups"
package=/caminho/para/sour-cream-selfhost-VERSAO.tar.gz
tar -xzf "$package" -C "$base/releases"
cd "$base/releases/$(basename "$package" .tar.gz)"
sha256sum -c SHA256SUMS
cat VERSION.txt
release="$PWD"
```

Altera `package` para o caminho real do ficheiro fornecido; mantém o nome original. Todos os hashes devem
apresentar OK. Guarda o pacote para eventual rollback, e mantém `base` e
`release` definidos nesta sessão de terminal.

## 3. Copiar os ficheiros originais

Copia o **conteúdo** da pasta Data da instalação GOG para
`$base/original/Data`. Por exemplo, a partir do PC onde já tens o jogo:

```bash
rsync -a --info=progress2 "/caminho/para/Jagged Alliance 2/data/" \
  utilizador@servidor:~/sourcream/original/Data/
```

No servidor, confirma a estrutura: os arquivos SLF devem estar diretamente
dentro de Data, não numa subpasta Data/Data.

```bash
find "$base/original/Data" -maxdepth 1 -iname '*.slf'
du -sh "$base/original/Data"
```

A cópia testada tinha 178 ficheiros e cerca de 902 MB. A aplicação aceita até
1 GiB de dados originais e monta a pasta em leitura. O UID do contentor (1654
na imagem atual) necessita de acesso de leitura e travessia. Não alteres os
ficheiros enquanto o serviço estiver ativo; para atualizar a cópia, para o
serviço, atualiza os dados e volta a iniciá-lo.

## 4. Criar credenciais do servidor

Escolhe um nome de utilizador privado. Gera uma palavra-passe única e guarda-a
num ficheiro separado da aplicação:

```bash
(umask 077; openssl rand -base64 32 > "$base/private/owner-password")
# O diretório pai continua privado (700); o ficheiro precisa de ser lido
# pelo utilizador não-root do contentor.
chmod 644 "$base/private/owner-password"
cp "$release/deploy/selfhost/.env.example" "$base/private/server.env"
chmod 600 "$base/private/server.env"
nano "$base/private/server.env"
```

Exemplo **a adaptar aos caminhos absolutos do teu servidor**:

```dotenv
SOURCREAM_PORT=8085
SOURCREAM_USERNAME=owner
SOURCREAM_SITE_DIR=/home/utilizador/sourcream/releases/sour-cream-selfhost-<commit>/deploy/selfhost/site
SOURCREAM_DATA_DIR=/home/utilizador/sourcream/original/Data
SOURCREAM_PASSWORD_PATH=/home/utilizador/sourcream/private/owner-password
SOURCREAM_PUBLIC_ORIGIN=
```

Em ambiente com ACL, em alternativa podes usar a permissão 0600 para o
ficheiro e conceder leitura ao UID 1654 com `setfacl -m u:1654:r`. Nunca
coloques a palavra-passe no .env, no Git ou na linha de comandos. O ficheiro
.env guarda apenas a localização do segredo.

## 5. Executar Docker Compose

Usamos sempre o mesmo nome de projeto **sourcream**. É isso que mantém o
mesmo volume de gravações quando atualizas a versão.

```bash
sc() {
  docker compose -p sourcream --env-file "$base/private/server.env" \
    -f "$release/deploy/selfhost/compose.yaml" "$@"
}
sc config --quiet
sc build
sc up -d
sc ps
curl -i http://127.0.0.1:8085/healthz
```

O build compila apenas o pequeno servidor ASP.NET Core/.NET 10; o motor Web
já veio compilado no pacote. Precisa de internet para obter imagens Docker e
dependências NuGet. O health check deve responder com HTTP **204**. O volume
`sourcream_sourcream-state` guarda as contas, sessões, gravações e tokens de dispositivo.
Os dados originais, o site e o ficheiro da palavra-passe ficam em leitura.

Abre `http://127.0.0.1:8085` **no próprio servidor** e autentica-te. Clica em
**Use server game data**, espera pela barra de progresso e escolhe **Play**.
O primeiro acesso descarrega a cópia do jogo; os seguintes reutilizam a
cache verificada desse navegador, desde que esteja disponível. Não é preciso
voltar a fazer login na loja.

## Atualizações rápidas da interface

O Compose de código-fonte separa o motor WASM, o launcher HTML/CSS/JavaScript
e o backend .NET. A primeira compilação depois desta mudança ainda cria a
nova camada do motor. Nas seguintes, quando apenas o launcher muda, o Docker
reutiliza o motor e o backend existentes; alterações ao backend só recompilam
o .NET. Continua a utilizar os mesmos três comandos na raiz do repositório:

```bash
git pull
docker compose build
docker compose up -d
```

Não uses `--no-cache` nem elimines a cache do Docker se pretendes beneficiar
desta otimização. Os dados originais e o volume de gravações continuam
independentes da imagem.

## Contas de utilizador e migração

O nome e a palavra-passe configurados no servidor passam a autenticar a
conta de administrador inicial. Os saves antigos e os tokens Android existentes
continuam na conta do administrador, sem alterar a base original.

No terminal Web, abre **Manage users** para criar utilizadores com uma
palavra-passe própria (mínimo 12 caracteres), desativar contas e redefinir
palavras-passe. Estas operações revogam as sessões afetadas; desativar uma conta
não elimina as gravações. Não existe registo público. O administrador pode
alterar a sua própria palavra-passe no ficheiro privado e recriar o contentor;
as sessões anteriores são invalidadas. Os novos utilizadores e as suas
palavras-passe não são definidos no .env.

As contas e os hashes de palavra-passe estão em `/state/accounts.sqlite3`.
Cada conta secundária tem uma base de saves em
`/state/account-saves/<id>/saves.sqlite3`; a base do administrador continua
em `/state/saves.sqlite3`. O volume existente preserva também as sessões
revogáveis entre recriações da imagem. O login pode manter a sessão durante
30 dias; a opção normal expira após 12 horas.

Para um restauro completo guarda o volume inteiro, o .env e o ficheiro
privado da palavra-passe do administrador. Mantém os backups confidenciais.
Nunca uses `docker compose down -v` durante uma atualização. Num computador
partilhado, usa perfis de navegador diferentes: o isolamento dentro da
aplicação não protege os dados locais de alguém com acesso ao perfil do
browser. Termina a sessão quando terminares de jogar. A autenticação do
Android permanece associada à conta de administrador; o emparelhamento
multiutilizador de Android fica para uma fase posterior.

O login local por HTTP só é permitido em loopback enquanto o
`SOURCREAM_PUBLIC_ORIGIN` estiver vazio. Para o Cloudflare Tunnel ou outro
proxy, define a origem HTTPS pública exata antes de entrares.

### Limites de login e auditoria (fase 2)

Por omissão o servidor identifica a origem pelo IP da ligação TCP (IPv6 por
prefixo /64), nunca por cabeçalhos enviados pelo cliente. Há limites temporários
por origem e por par origem/conta, atraso progressivo limitado por conta
normalizada e concorrência limitada de verificação (global, por origem e por conta). Os limites em memória
reiniciam com o processo; uma conta não fica bloqueada permanentemente.
Um pedido limitado recebe HTTP 429 e Retry-After.

Atrás de um proxy, o endereço visto pelo servidor pode ser o do proxy: as
tentativas de todos os clientes desse proxy partilham a quota. Apenas para um
conector **Cloudflare Tunnel isolado e com IP fixo**, que sobrescreva
`CF-Connecting-IP` e que esteja numa rede de confiança exclusiva, podes
configurar `SOURCREAM_TRUSTED_CF_PROXY_IP` com o endereço TCP exato desse
conector (não o endereço público do cliente). Deixa vazio se não conseguires
confirmar estas condições. Não confies numa rede Docker partilhada nem em
`X-Forwarded-For`; não exponhas o acesso direto ao serviço. Valida primeiro
em ambiente de teste. Mantém `SOURCREAM_LEGACY_BASIC=0`: o modo básico de
compatibilidade não usa os controlos de login por formulário.

A auditoria persiste em `/state/security-audit.sqlite3`, no volume privado
existente. Regista datas UTC, tipo e resultado de login, logout, alterações de
conta, revogação de sessões e registo/revogação de dispositivos. Identificadores
de origem e nomes tentados são HMACs pseudónimos; não guarda passwords, tokens,
cookies, nomes de dispositivo, IPs em claro, corpos de pedidos ou saves.
Recusas repetidas por limite são agregadas por amostragem (uma por 30 segundos).
A retenção é de 30 dias ou 10 mil eventos, o que ocorrer primeiro; há poda no
arranque, na escrita e manutenção horária. A leitura de até 200 eventos recentes
está em **Gerir utilizadores → Auditoria de segurança** e na API
`GET /api/security/audit`, apenas para o administrador autenticado
com sessão e cabeçalho `X-SourCream-Account: owner` (não por token Android).
Os eventos são informativos, não um registo inviolável. O servidor emite um
aviso fixo se a auditoria falhar; verifica o espaço e permissões do volume.
Inclui o volume completo em backups privados e aplica também uma política de
retenção aos backups; não publiques a base de auditoria.

## 6. HTTPS e acesso a partir de outros dispositivos

Não mudes a porta do Compose para 0.0.0.0 ou para uma porta HTTP exposta à
Internet. O Compose publica apenas em 127.0.0.1; deixa o teu reverse proxy
tratar do HTTPS. Utiliza um domínio privado acessível aos teus dispositivos
e uma VPN/restrição de rede quando possível.

No `server.env`, define a origem externa exata, por exemplo:

```dotenv
SOURCREAM_PUBLIC_ORIGIN=https://ja2.exemplo.pt
```

Exemplo para um virtual host **HTTPS já configurado no Nginx no mesmo
servidor** (usa o teu domínio real e certificado preexistente). Acrescenta
esta localização ao respetivo bloco HTTPS:

```nginx
location / {
    proxy_pass http://127.0.0.1:8085;
    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header Authorization $http_authorization;
    proxy_buffering off;
    proxy_cache off;
    client_max_body_size 10m;
    proxy_read_timeout 120s;
}
```

Valida a configuração (`nginx -t`) e recarrega o teu proxy pelo método
habitual. Aplica a mudança do .env com `sc up -d`. Se o proxy também estiver
em Docker, utiliza uma rede Docker privada e o nome do serviço/porta interna
8080, em vez de publicar o HTTP na rede. A origem configurada continua a ser
o endereço HTTPS que aparece no navegador.

A aplicação exige autenticação própria, incluindo nos ficheiros do jogo.
Não suprimas o cabeçalho Authorization, nem uses uma cache CDN partilhada.
Visita `https://<o-teu-dominio>` a partir do Chrome e confirma o login e o
carregamento. Uma requisição sem autenticação à raiz apresenta a página de login. O manifesto, os ficheiros do jogo e as APIs protegidas respondem 401. O CSS do login e /healthz são públicos, sem dados de jogo.

## 7. Gravações Web e Android

### Web

Guarda normalmente no jogo. O estado informa primeiro que o save foi gravado
no navegador e depois que foi sincronizado com o servidor. Noutro navegador
autenticado, o launcher descarrega as gravações antes de Play. Se a rede
falhar durante uma campanha, continua a gravar localmente e aguarda ou usa
**Retry save synchronization**.

Quando duas versões divergem, o servidor preserva uma cópia com nome de
conflito e mantém o original. Não escolhe automaticamente com base apenas no
relógio. As gravações podem continuar a ser exportadas individualmente (.sav)
ou como backup (.scsaves).

### Android

Instala a versão Android compatível com a API de sincronização. Se já tens
uma instalação, só a atualizes diretamente com um APK da mesma assinatura.
Mantém os teus saves e exporta uma cópia antes de mudar de build ou assinatura.

1. Abre o launcher Web em HTTPS e entra como proprietário.
2. Em **Manage Android devices**, introduz um nome (ex.: Pixel) e gera um
   token. Copia-o nessa altura: é apresentado uma única vez.
3. No launcher Android, abre **SAVE SYNC → CONFIGURE**, introduz a origem
   HTTPS e o token, e escolhe **CONNECT**. Mantém a cópia Data do jogo importada no Android: o token permite
   apenas acesso à API de saves, não transfere o jogo original.
4. A sincronização corre antes de Play e depois de voltares normalmente ao
   launcher. Se a rede falhar, usa **SAVE SYNC → Sync now / retry**.
   Abre a versão Web para continuar a seguir.
5. Se o telemóvel for perdido ou já não for utilizado, revoga-o no painel
   Web. Desligar a ligação Android mantém os saves locais.

Não uses HTTP remoto nem desatives a validação de certificados. Cada
dispositivo tem o seu token, distinto da palavra-passe do proprietário.

## 8. Backup antes de atualizações

A base de dados tem até cinco revisões por slot. Para um backup consistente
do volume inteiro, para o serviço temporariamente:

```bash
volume=sourcream_sourcream-state
backup="$base/backups/state-$(date -u +%Y%m%dT%H%M%SZ).tgz"
sc stop sourcream
(umask 077; docker run --rm --read-only --network none --user 0:0 \
  -v "$volume:/state:ro" --entrypoint tar sour-cream-selfhost:local \
  -czf - -C /state . > "$backup")
sc start sourcream
tar -tzf "$backup"
```

Confirma que aparece `saves.sqlite3`. Guarda os backups fora da máquina
quando possível, em armazenamento privado. Não copies só o SQLite enquanto
estiver aberto; também os ficheiros WAL/SHM podem fazer parte do estado.
A pasta original Data e as credenciais são guardadas separadamente.

## 9. Atualizar ou voltar à versão anterior

1. Cria o backup acima.
2. Extrai o novo pacote para **outro diretório** em `$base/releases`.
   Verifica `SHA256SUMS`.
3. Define `release` para a pasta nova e altera apenas
   `SOURCREAM_SITE_DIR` em `$base/private/server.env` para o site novo.
4. Executa:

```bash
sc build
sc up -d
sc ps
curl -i http://127.0.0.1:8085/healthz
```

O nome de projeto e o volume mantêm-se. **Nunca uses `docker compose down -v`
para atualizar**. Se a atualização não funcionar, aponta `release` e
`SOURCREAM_SITE_DIR` para a versão anterior e repete build/up. Se houver
migração de base de dados incompatível, usa um volume recuperado do backup
em vez de sobrescrever a base atual.

Para testar um restauro num volume separado sem apagar o original:

```bash
restored=sourcream-recovery-$(date -u +%Y%m%dT%H%M%SZ)
docker volume create "$restored"
docker run --rm -i --read-only --network none --user 0:0 \
  -v "$restored:/state:rw" --entrypoint tar sour-cream-selfhost:local \
  -xzpf - --numeric-owner -C /state < "$backup"
```

Cria um projeto de teste independente que utilize esse volume externo em
/state e a porta loopback 8086. A configuração abaixo não altera o projeto
principal:

```bash
cat > "$base/private/recovery.override.yaml" <<ENV
volumes:
  sourcream-state:
    external: true
    name: $restored
ENV
SOURCREAM_PORT=8086 SOURCREAM_PUBLIC_ORIGIN= \
  docker compose -p sourcream-recovery --env-file "$base/private/server.env" \
    -f "$release/deploy/selfhost/compose.yaml" \
    -f "$base/private/recovery.override.yaml" up -d
curl -i http://127.0.0.1:8086/healthz
```

Confirma os nomes e saves em http://127.0.0.1:8086 antes de considerar qualquer
troca em produção. Depois para o projeto de recuperação (sem eliminar volumes).
 Restaurar
um backup antigo pode regressar a uma lista antiga de tokens: revê/revoga
dispositivos novamente se necessário.

## 10. Diagnóstico rápido

| Sintoma | O que verificar |
|---|---|
| Health não responde 204 | `sc ps`, `sc logs --tail 50 sourcream`, caminhos/ permissões/estrutura Data, porta disponível. |
| 401 | Nome do proprietário e palavra-passe do ficheiro privado. Android usa token do dispositivo, não a palavra-passe. |
| 403 ao sincronizar | `SOURCREAM_PUBLIC_ORIGIN` tem de coincidir exatamente com a origem HTTPS do navegador e o proxy deve preservar autenticação. |
| Volta a descarregar dados | Mesmo navegador/perfil e origem; cache ativa e espaço de armazenamento disponível; cache pode ser removida pelo navegador. |
| Save não aparece noutro dispositivo | Confirma o estado da sincronização no dispositivo onde gravaste; volta ao launcher Android ou usa Retry. |
| Limite de gravações | API limita cada save a 8 MiB, 128 slots e 256 MiB lógicos. Exporta uma cópia; não apagues diretamente a base de dados. |

## Opcional: gerar o pacote a partir do código

Se preferires compilar em vez de usar o pacote preparado, no checkout da
versão Web self-hosted, instala Git, Python 3, CMake, Ninja, o compilador
C/C++, curl e Rustup. Usa o mesmo toolchain fixo da CI:

```bash
bash web/build-selfhost-web.sh "$HOME/sc-web-build" "$HOME/sc-web-site"
python3 deploy/selfhost/package.py "$HOME/sc-web-build/ja2-web" \
  "$HOME/sour-cream-selfhost.tar.gz"
```

A compilação inicial do motor é substancialmente mais demorada que a
instalação Docker. Se já tens um build local validado, podes empacotá-lo com
`--engine-commit <SHA>` desde que o código que afeta o motor continue
idêntico. O script recusa alterações de código do motor incompatíveis,
ficheiros inesperados/ausentes e sobrescrever um pacote existente. O resultado
é privado; não é publicado automaticamente.

**Compatibilidade validada na bancada:** Chrome no PC, Firefox e WebKit
(Playwright em Linux) abriram o jogo real. Nas três reaberturas, os 902 MB
de dados foram reutilizados sem novos downloads. WebKit utilizou a cache
IndexedDB alternativa. O ensaio WebKit em Linux não equivale a certificar
Safari real em macOS/iOS. Chrome PC continua a ser o alvo prioritário.
A sincronização Android foi confirmada num emulador x86_64, incluindo gravação
offline e retorno exato ao Chrome. O motor continua a precisar de RAM para
os dados do jogo, mesmo quando estes já estão em cache.
