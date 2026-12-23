# SC-09 / Android — Interface em português de Portugal

**Estado:** localização do launcher Android, port do motor e integração com o redesenho [Arulco Field Command](ANDROID-FIELD-COMMAND-PLAN.md). Base: android-enhancement 38a6f7a9 (PR #81).

## Comportamento e compatibilidade

- No launcher: **Opções → Mudar idioma → Português (Portugal)**. Inglês e idioma do sistema também disponíveis. AppCompat conserva a escolha nas preferências da aplicação em Android 12 e anteriores; em Android 13 ou superior delega na preferência de idioma da aplicação do sistema. Nenhuma destas escolhas altera a edição dos dados originais do Jagged Alliance 2.
- A designação visível do launcher é Jagged Alliance 2, com o subtítulo Nome de código: Sour Cream / Codename: Sour Cream. Identificadores do pacote, bibliotecas e diretórios mantêm-se.
- Catálogo PT-PT: 105 recursos de interface, incluindo ações, estados, validação, acessibilidade, importação/exportação, opções, sincronização e registos. Os nomes de ficheiros, valores de protocolo e registos técnicos do motor não são traduzidos. Mensagens de erro técnicas aparecem dentro de um contexto localizado.
- As opções geradas a partir de game.json usam traduções por JSON pointer para todos os 75 caminhos e 72 descrições declarados no esquema desta revisão. O recurso padrão é vazio para preservar os títulos/descrições do esquema em inglês e permitir fallback de campos novos sem alterar regras, valores ou a serialização. Os valores JSON numéricos continuam com ponto decimal mesmo quando a interface usa vírgula.
- A opção de idioma não toca nas gravações, na pasta Data ou nas credenciais de sincronização. A configuração ainda não guardada do launcher permanece no ViewModel quando se recria a Activity para mudar de idioma. A alteração de idioma não está disponível durante a importação ou transferência de gravações.

## Integração do idioma do motor

- A branch de integração Android aplica o patch comum do motor do commit 4ba4e715, sem alterações Web. Em **Dados → Idioma da interface do jogo**, após a seleção da edição dos dados originais, escolhe idioma original, inglês ou português de Portugal. A preferência de jogo tem armazenamento separado do idioma do launcher, e mantém-se mesmo se o utilizador fechar o launcher antes de iniciar uma campanha.
- O Android escreve a opção `ui_language` em ja2.json somente quando lança o jogo, usando os identificadores originais do contrato Rust (`original`, `en`, `pt-PT`). A configuração existente continua válida; um valor inválido recai no idioma original, sem descartar as restantes opções. Os campos do motor/mod que o launcher não edita são mantidos. A migração anteriormente existente do caminho externo de saves continua inalterada.
- O motor só usa a tradução PT-PT/EN com os dados originais ingleses, devido ao mapa de glifos. O seletor fica indisponível com as outras edições, com uma explicação: o idioma efetivo será o original. A preferência escolhida é preservada caso o jogador volte à edição inglesa. A mudança não altera áudio, textos de história, dados proprietários ou gravações.

## Verificação

- Gradle offline: `cd android && ./gradlew --offline --no-daemon --max-workers=2 :app:processDebugResources :app:compileDebugKotlin :app:compileDebugJavaWithJavac :app:testDebugUnitTest`. Os recursos e Java/Kotlin compilaram. Os 12 testes JVM passaram, incluindo paridade de recursos, placeholders, cobertura do esquema, fallback, números decimais, importação e sincronização.
- Emulador visível JA2_Test, Android 37 x86_64, 1080×2400, 420 dpi, em retrato. APK de QA com ID distinto (`.localizationqa`), Java/Kotlin/recursos da alteração e as bibliotecas x86_64 previamente compiladas da mesma base nativa (PR #81 só alterou código/interface Android). Verificação real por toque no launcher:
  - EN → PT-PT: separadores, nome de código, opções, registos, seletor da versão original, campos e ações de gravações/sincronização localizados. A seleção temporária German manteve-se como Alemão durante a recriação.
  - O separador Jogo carregou através de JNI o esquema real e apresentou os títulos e descrições traduzidos.
  - O código de idioma pt-PT permaneceu após force-stop e novo arranque do pacote QA. Regresso explícito a en confirmou a apresentação em inglês, incluindo títulos e descrições originais do esquema.
  - A gravação sintética do pacote QA manteve o mesmo SHA-256 após mudar idioma.
- Não se alterou a instalação Android normal nem qualquer Pixel. A prova de UI não é uma nova compilação C++/Rust nem substitui um APK integral na CI. Ainda falta validar Android anterior ao API 33, modo horizontal, importação e sincronização reais e uma campanha em português num dispositivo físico. Agrupar estes testes após o redesenho do launcher e a integração do idioma do motor. Sem dados proprietários nos testes/repositório.

### Verificação da integração do motor

- Patch comum de 33 ficheiros aplicado sem conflitos à base Android: Rust, C++, nove catálogos PT-PT e dois testes independentes. Nenhum ficheiro Web ou workflow alterado. O teste de catálogos validou 2136 posições, 1863 traduções, marcadores de formato, atalhos e glifos; o teste C++ de composição/codificação de glifos também passou.
- Recursos Java/Kotlin e 16 testes JVM passaram, incluindo a paridade dos 109 recursos de interface, os três valores exatos do contrato nativo, fallback de identificadores inválidos, seleção independente e preservação dos campos de configuração.
- Os testes em emulador acima correspondem ao launcher Android antes desta integração do motor. A integração com o redesenho foi validada com 18 testes JVM e o novo seletor no APK de interface QA, incluindo persistência, fallback e conservação da edição dos dados. Ainda não houve nova compilação C++/Rust integral para Android nem validação da campanha PT-PT no motor Android. Exigem a build nativa CI e uma sessão Android real; não substituir as bibliotecas em produção por bibliotecas QA da base anterior.
