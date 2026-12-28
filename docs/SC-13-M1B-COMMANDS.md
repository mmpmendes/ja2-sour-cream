# SC-13 M1b.4d — prova de execução e resultado durável

## Limite da prova

O transporte de comandos é deliberadamente experimental e desligado por defeito.
Requer simultaneamente `SOURCREAM_COOP_LOBBY=1`,
`SOURCREAM_COOP_SESSION_PROOF=1`, `SOURCREAM_COOP_PROJECTION_PROOF=1`
e `SOURCREAM_COOP_COMMAND_PROOF=1` com o worker nativo Linux experimental
`e9bd981`. Só permite duas posturas (agachar/levantar) para o IMP próprio,
no cenário A9 de nível zero, fora de combate e de transições.
Não constitui combate cooperativo, movimentação geral, gestão de múltiplas
equipas, economia, chegada inicial completa, UI final ou jogo de campanha
do início ao fim. O limite de 4096 intenções aceites por campanha é da prova;
não é o limite de um futuro produto.

## Contrato de autoridade

O WebSocket autenticado aceita um pedido com época, UUID canónico, revisão
da vista, perfil e ação explícita. A conta é obtida da sessão validada;
o perfil é resolvido pelo mapeamento privado da campanha. O servidor só
aceita nova intenção num worker pausado, limpo, em época/vista corrente e
com os dois membros presentes. Conserva uma linha de intenção no SQLite
na mesma transação que marca o runtime como sujo. É executado um comando
de cada vez; a compressão estratégica fica suspensa.
O IPC nativo tem um selo temporário de presença independente da permissão
de avançar o relógio. O motor valida novamente propriedade, revisão, estado
tático e postura, e usa a rotina original `UIHandleSoldierStanceChange`.
Se a ação for aplicada, guarda uma geração imutável. Falhar a gravação
interrompe o worker, em vez de publicar uma ação sem confirmação durável.
O servidor confirma a geração, hash e save em SQLite atomicamente com
o resultado; só então atualiza a projeção de cada conta. Rejeições do motor
não avançam a geração. O UUID repetido com o mesmo payload devolve o
resultado persistido, inclusive se pertence à época anterior; alterações
ao payload de um UUID aceite são conflito. Um UUID novo de época antiga
é recusado. Uma intenção que ficou pendente por falha do worker é marcada
abandonada na próxima época e não é reexecutada automaticamente.

A página de prova mantém somente a identidade do pedido em sessionStorage
da aba, por conta e campanha, para repetição explícita após perda de
resposta/reload. Não contém o save do motor nem dados privados de outra
conta. A vista desaparece na desconexão. As duas opções de postura são
controles temporários, não o layout final JA2.

## Evidência e repetição

Fixture QA descartável de dois IMPs, A9, SHA-256
`384ca01450a9b97f59f2dc16aae8d82c2dbd1bd3c0770a3ce804fb959318667d`
criada na prova M0 separada; o bootstrap de campanha fresco foi validado
antes de semear a fixture, não é uma campanha que tenha chegado
naturalmente a este estado. Os recursos locais autorizados são leitura,
o áudio não é reproduzido e não há publicação de dados/saves.

- Teste nativo: rejeição por ausência e perfil errado, alteração real
  de animação 1→2 e altura 6→3, revisão 1→2, checkpoint 0→1.
- Dois contextos Chrome separados: agachar/levantar, delta privado
  de Alpha, Bravo inalterado; perda deliberada da confirmação no cliente
  e socket fechado; repetir UUID resulta na mesma geração 2, mesmo
  resultado; payload alterado, conta/perfil errado, época antiga,
  ausência rejeitados. Inventários privados, câmara independente,
  zero saves no browser e bytes originais preservados.
- Reinício abrupto do servidor de testes após commits: nova época 2,
  geração 2, hash persistido e UUID previamente aplicado devolve
  resultado cacheado; novo UUID da época anterior recusado.
- 165 testes do motor, 4 testes JS de projeção e gap/resync e
  regressões API/lobby com a prova desligada passaram.

O teste integrado `web/selfhost/coop-projection-smoke.py` com
`SOURCREAM_COOP_COMMAND_PROOF=1` usa dois Chrome autenticados e o
nativo real, chamando `coop-projection-browser.cjs` e
`coop-command-restart.cjs`. Os testes de queda do host apenas criam,
identificam e interrompem subprocessos isolados de teste. A prova de
perda de confirmação é uma descarte intencional da resposta antes de
a aplicação a consumir; não pretende medir a rede WAN. O intervalo de
heartbeat de 650 ms é de prova, não uma meta de latência de produção.
A prova não demonstra execução exatamente-uma-vez para todas as ações
do jogo, nem todas as janelas de falha entre mutação e commit de disco.

Validação adicional em 26/12: descartámos uma confirmação aplicada, fechámos
o WebSocket e recarregámos a página inteira. O pedido sem resposta sobreviveu
na aba, e o retry explícito devolveu o resultado anterior na geração 2, sem
ficheiro de save local. Após interrupção abrupta do servidor, o resultado
persistiu na época 2. Numa terceira época parámos o subprocesso nativo
exclusivo do teste antes de enviar a ação, confirmámos a intenção SQLite
pendente/dirty=1 e terminámos ambos os subprocessos QA. O novo servidor,
época 4, marcou a intenção abandonada, manteve exatamente o hash e geração
2, limpou dirty e não a reexecutou. Resultado final: dois comandos
efetivamente aplicados e uma intenção abandonada, nenhum terceiro efeito.
Esta janela testa a falha depois do registo de intenção e antes da execução;
não simula uma falha física de disco no instante da gravação.

Validação independente de reload nativo: o checkpoint de agachar (geração
1, SHA-256 `47ec0d8baa968d339e0e9a777457cd6d2d5eb6343054477af62c695c3e21513d`)
foi carregado num processo novo usando o protocolo legado de três campos.
O ator 51 manteve animação 2 e altura 3 (agachado), com a posição original.

Regressão completa da M1b anterior com comandos desligados: API e lobby,
criação original dos dois IMP, formulários Chrome e rascunhos/restauro,
duas sessões privadas, tab duplicada, perda real de socket/heartbeat,
revogação, regresso da mesma conta, relógio congelado, recuperação de
falha do host no evento original e gravação/restauro transacional na
fixture estável passaram. Build .NET sem erros/avisos; código e testes
ficam apenas em ramos locais. Os dados e checkpoints de origem mantêm
os hashes e as gravações pessoais não foram tocadas.
