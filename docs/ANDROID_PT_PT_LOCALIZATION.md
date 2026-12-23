# SC-09 / Android — Interface em português de Portugal

**Estado:** implementação da localização Android (não inclui a localização do motor nem a nova direção artística). Base: android-enhancement 38a6f7a9 (PR #81).

## Comportamento e compatibilidade

- No launcher: **Opções → Mudar idioma → Português (Portugal)**. Inglês e idioma do sistema também disponíveis. AppCompat conserva a escolha nas preferências da aplicação em Android 12 e anteriores; em Android 13 ou superior delega na preferência de idioma da aplicação do sistema. Nenhuma destas escolhas altera a edição dos dados originais do Jagged Alliance 2.
- A designação visível do launcher é Jagged Alliance 2, com o subtítulo Nome de código: Sour Cream / Codename: Sour Cream. Identificadores do pacote, bibliotecas e diretórios mantêm-se.
- Catálogo PT-PT: 105 recursos de interface, incluindo ações, estados, validação, acessibilidade, importação/exportação, opções, sincronização e registos. Os nomes de ficheiros, valores de protocolo e registos técnicos do motor não são traduzidos. Mensagens de erro técnicas aparecem dentro de um contexto localizado.
- As opções geradas a partir de game.json usam traduções por JSON pointer para todos os 75 caminhos e 72 descrições declarados no esquema desta revisão. O recurso padrão é vazio para preservar os títulos/descrições do esquema em inglês e permitir fallback de campos novos sem alterar regras, valores ou a serialização. Os valores JSON numéricos continuam com ponto decimal mesmo quando a interface usa vírgula.
- A opção de idioma não toca nas gravações, na pasta Data ou nas credenciais de sincronização. A configuração ainda não guardada do launcher permanece no ViewModel quando se recria a Activity para mudar de idioma. A alteração de idioma não está disponível durante a importação ou transferência de gravações.

A tradução do motor desenvolvida separadamente usa a configuração `ui_language` (pt-PT, en, original). Quando estiver disponível em **android-enhancement**, integrar um seletor de idioma do jogo em separado, com `original` por defeito, sem confundir a edição original dos dados ou o idioma da interface Android. Esta implementação não escreve uma opção desconhecida no ficheiro de configuração.

## Verificação

- Gradle offline: `cd android && ./gradlew --offline --no-daemon --max-workers=2 :app:processDebugResources :app:compileDebugKotlin :app:compileDebugJavaWithJavac :app:testDebugUnitTest`. Os recursos e Java/Kotlin compilaram. Os 12 testes JVM passaram, incluindo paridade de recursos, placeholders, cobertura do esquema, fallback, números decimais, importação e sincronização.
- Emulador visível JA2_Test, Android 37 x86_64, 1080×2400, 420 dpi, em retrato. APK de QA com ID distinto (`.localizationqa`), Java/Kotlin/recursos da alteração e as bibliotecas x86_64 previamente compiladas da mesma base nativa (PR #81 só alterou código/interface Android). Verificação real por toque no launcher:
  - EN → PT-PT: separadores, nome de código, opções, registos, seletor da versão original, campos e ações de gravações/sincronização localizados. A seleção temporária German manteve-se como Alemão durante a recriação.
  - O separador Jogo carregou através de JNI o esquema real e apresentou os títulos e descrições traduzidos.
  - O código de idioma pt-PT permaneceu após force-stop e novo arranque do pacote QA. Regresso explícito a en confirmou a apresentação em inglês, incluindo títulos e descrições originais do esquema.
  - A gravação sintética do pacote QA manteve o mesmo SHA-256 após mudar idioma.
- Não se alterou a instalação Android normal nem qualquer Pixel. A prova de UI não é uma nova compilação C++/Rust nem substitui um APK integral na CI. Ainda falta validar Android anterior ao API 33, modo horizontal, importação e sincronização reais e uma campanha em português num dispositivo físico. Agrupar estes testes após o redesenho do launcher e a integração do idioma do motor. Sem dados proprietários nos testes/repositório.
