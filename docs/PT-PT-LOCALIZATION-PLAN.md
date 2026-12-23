# Sour Cream — localização integral em português de Portugal

## Objetivo e princípios

A interface deve ficar natural em português de Portugal (PT-PT), com o
inglês disponível. Não confundir o idioma da interface com a edição dos
ficheiros originais que o motor precisa de ler. A versão original de JA2,
os nomes de ficheiros, a compatibilidade das gravações, os tokens e os
identificadores de protocolo permanecem inalterados.

A tradução segue o vocabulário de jogo e a estética de Arulco: «Centro de
Operações», «Dossiers de campanha», «Gravações», «Mercenário», «Esquadrão»,
«Setor», «Inventário», «Recrutar», «Missão», «Turno», «Mapa estratégico».
Evitar brasileirismos («usuário», «tela», «salvar», «cadastro»); preservam-se
nomes próprios, marcas e siglas como Sour Cream, JA2, A.I.M., M.E.R.C.,
Bobby Ray, Android, WebM e os formatos .sav/.scsaves.

## Inventário e sequência

**Prioridade confirmada:** concluir e validar o launcher Web antes de integrar
as restantes interfaces. A tradução Android segue num ramo próprio baseado
em `android-enhancement`, para não incluir alterações Android no PR Web.

### 1. Launcher Web, incluindo autenticação (primeira entrega)

- Ecrã de entrada, opções de idioma e sessão, área de administração,
  mensagens de erro, reautenticação durante o jogo.
- Central de Operações, carregamento, cache, recuperação de erros, dossiers,
  importação/exportação de saves, emparelhamento Android e vídeos locais.
- Barra de jogo, fullscreen, estado de gravações e avisos de saída.
- Inglês como alternativa; idioma do browser seleciona PT-PT quando
  português, opção explícita persistente por browser.
- Catálogo de texto comum, mensagens dinâmicas com parâmetros, etiquetas
  acessíveis, datas e números locais. Os estados internos e a API mantêm
  os identificadores originais; nunca depender de texto traduzido para
  interpretar estados ou sincronizar dados.
- A troca de idioma deve ser feita antes de jogar ou no próximo arranque,
  sem recarregar uma campanha em curso. O catálogo nunca contém dados de
  utilizador, passwords, nomes de ficheiros ou valores de saves.
- Verificação de layout e fluxos em PT-PT e EN; validação em Chromium,
  Firefox e WebKit. Novas etapas Web devem continuar a aproveitar a cache
  Docker do motor já compilado.

### 2. Launcher Android

- Inventariar strings XML, layouts e textos hardcoded em Java/Kotlin.
- Recursos Android `values-pt-rPT`, seletores, importação de dados,
  permissões, configurações, saves, sincronização e tratamento de erros.
- Manter o idioma original como fallback, tokens e API inalterados.
- Validar em emulador e agrupar interações num teste de Pixel real.

### 3. Launcher desktop

- Inventariar controlos e diálogos FLTK de `src/launcher/Launcher.cc`;
  extrair textos para catálogo.
- Escolha de idioma persistente, validação do tamanho dos controlos,
  atalhos, diretórios, mods e mensagens.

### 4. Interface do motor (menu, estratégico, tático e portátil)

A edição dos recursos vanilla é hoje controlada por
`VanillaVersion` em Rust e `GameVersion` em C++. Não existe PT-PT nessa
enumeração. `L10n::GetSuffix` e `TranslatableString::FileLoader` usam a
versão dos recursos para localizar catálogos. Introduzir uma preferência
independente de idioma da interface, sem declarar que existe uma edição
vanilla portuguesa.

Há 9 catálogos ingleses em `assets/externalized/strings/` e o catálogo
principal `translation-eng.json` tem 217 chaves e 1 901 entradas de texto.
Tradução por blocos: menus, opções, mapa estratégico, inventário, combate,
contratos, portátil, finanças, ferramentas e mensagens. Criar os catálogos
PT-PT com fallback inglês por chave, quando necessário.

Preservar tamanho e ordem das listas, placeholders (%s, %d, etc.), códigos
de formatação, combinações de teclas, quebras de linha e metadados. O
carregador C++ exige dimensões exatas. Testes automatizados comparam a
estrutura, placeholders e chaves; testar glifos á, ã, â, ç, é, ê, í, ó,
ô, õ, ú e maiúsculas na fonte original. Rever botões e textos truncados em
640×480 e nos ecrãs móveis.

### 5. Texto de recursos originais e acabamento

Certos textos, diálogos, vozes e imagens com letras pertencem aos
ficheiros originais do jogo, não aos catálogos de interface do motor.
Não extrair nem distribuir recursos proprietários. Inventariar o que
continua em inglês após a tradução de interface, distinguir UI de
diálogos/conteúdo e avaliar mecanismos de mod/tradução criados de raiz
com separação dos dados adquiridos legalmente. Não substituir nem
alterar os ficheiros originais no servidor.

## Critérios de aceitação

- PT-PT e EN selecionáveis, sem perda de gravações ao trocar de idioma.
- Zero alterações em protocolos, dados originais e compatibilidade de saves.
- Todas as mensagens da interface da fase traduzidas; diagnósticos internos
  do motor podem continuar em inglês até à respetiva fase.
- Revisão de vocabulário, formatação, largura de textos e acessibilidade.
- Testes linguísticos e funcionais por fase; PRs pequenos, só código,
  traduções próprias, testes e documentação; não incluir imagens de jogo,
  dados, ficheiros de voz originais nem binários.

## Estado da fase 1

O catálogo Web PT-PT inclui também o formulário de autenticação, os erros
de importação e sincronização, a administração de utilizadores, a gestão
Android e os rótulos visuais dos seletores de ficheiros. As janelas nativas
de seleção do sistema operativo, os erros técnicos desconhecidos e o
conteúdo dentro do motor continuam no idioma original até às fases
correspondentes.

Teste de aceitação local: browser com idioma PT-PT escolhe o idioma por
defeito, autentica, cria conta, importa uma gravação, sincroniza, carrega
dados, apresenta o progresso localizado e muda EN/PT-PT conservando a
mesma gravação. Os testes de layout EN e PT-PT nos três motores ficam
preparados no CI Linux.

A validação adicional em Chrome cobre também a escolha explícita antes do
login e a persistência sem parâmetro no URL, redefinição de palavra-passe,
ativação/desativação de utilizadores, emissão e revogação de tokens Android
com dados sintéticos e saída da sessão mantendo o idioma.
