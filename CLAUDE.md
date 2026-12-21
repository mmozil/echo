# CLAUDE.md — Echo

## Resumo

Echo é um leitor de documentos com voz AI. Entra **qualquer formato** (PDF, EPUB, Word, TXT/Markdown, página salva, texto colado, link, **foto de página com OCR**) → tudo vira PDF → extração de texto → TTS com Microsoft Edge. Speechify pessoal, gratuito. Desde 21/12/2026 também: velocidade até 4×, vozes em 6 idiomas, marcadores com nota, timer para dormir e IA (resumo, perguntar ao livro, quiz, podcast). Ver **«Entrada de qualquer formato»** e **«IA»** abaixo.

**URLs:**
- Web: https://echo.hovio.com.br
- API: https://echo.hovio.com.br (mesma origem)
- Mobile: app nativo iOS + Android em `mobile/` (Expo SDK 54)

**Repo:** github.com/mmozil/echo
**Stack:** Python 3.13, FastAPI, Edge TTS, PyMuPDF, PDF.js (web), React Native (mobile), SQLite

## Comandos

```bash
# Backend dev
pip install -r requirements.txt
DB_PATH=./data/echo.db UPLOAD_DIR=./data/uploads AUDIO_DIR=./data/audio uvicorn main:app --reload --port 8095

# Docker (produção usa docker-compose)
docker compose up --build

# Mobile (Expo)
cd mobile
npm install
npx expo start --dev-client   # 🚨 NÃO Expo Go — ver abaixo
```

## Mobile (`mobile/`)

App nativo React Native + Expo SDK 54, mesmo backend. Compartilha login/progresso com a versão web automaticamente via JWT em SecureStore + `PUT /api/documents/{id}/progress`.

- **Estrutura:** Expo Router (file-based) — `app/_layout.tsx`, `app/login.tsx`, **abas** em `app/(abas)/` (`index.tsx` = biblioteca, `buscar.tsx`, `ajustes.tsx`, `_layout.tsx`), `app/reader/[id].tsx`, `app/fotos.tsx`, `app/adicionar.tsx`, `app/ia/[id].tsx`
- **Áudio:** **`react-native-track-player` v4** (background + controles na tela de bloqueio). `expo-av` continua no `package.json` como sobra da fase anterior, **sem um único import** — não é o motor.
- 🚨 **Expo Go NÃO serve.** O `TrackPlayerModule` é código nativo e não existe lá: no Expo Go o app abre e simplesmente não sai som, e o diagnóstico natural (errado) é "o áudio do mobile quebrou". Usar dev-client ou build nativo.
- 🚨 **`react-native-track-player` NÃO entra em `plugins` do `app.json`.** A versão 4.1.2 não traz `app.plugin.js`, e listá-la ali fazia `npx expo config`/`prebuild`/`eas build` **abortar** antes de gerar o projeto nativo (*"Verify that react-native-track-player includes a config plugin"*) — nenhum binário podia ser produzido. O pacote não precisa de plugin: o `AndroidManifest.xml` dele já declara o `MusicService` com `foregroundServiceType="mediaPlayback"`, e as permissões estão em `android.permissions`.
- 🚨 **O avanço de trecho mora em `service.ts`, fora da árvore do React.** Ele vivia num `useTrackPlayerEvents` dentro de `reader/[id].tsx`: sair da tela de leitura desmontava o componente, o React limpava a inscrição, e a voz parava no fim do trecho corrente. Hoje a tela só **registra** como avançar (`definirAvanco` em `src/lib/player.ts`) e o playback service chama. **Não pôr cleanup no desmonte** — seria devolver o defeito.
- **Highlights:** `react-native-svg` com mesma técnica de path do web (1 path com sub-paths round-rect por linha da frase)
- **PDF rendering:** PNG do servidor (`/api/documents/{id}/pages/{p}.png`) — sem PDF.js no mobile, mesma estratégia do fallback web
- **Sync:** progresso salva em cada chunk transition; web detecta no foco da aba via `GET /api/documents/{id}`

### O app com tudo da web (21/12/2026 — versão 0.2.0, build 14)

O que a web ganhou em 21/12 chegou ao app, com as mesmas rotas do servidor (nenhuma rota nova):

| Onde | O quê | Arquivo |
|---|---|---|
| Biblioteca | **+ Adicionar**: fotografar páginas · fotos da galeria · arquivo (o seletor do iOS já mostra iCloud, Drive, OneDrive, Dropbox) · colar texto · link. Cartão com andamento (`status_detalhe`, consulta a cada 2 s) e erro com a frase do servidor; tocar e segurar = renomear/apagar; sem rede, lista os livros baixados | `app/index.tsx` |
| Fotos | Câmera ou galeria (a **ordem do toque** é a ordem das páginas), reduz a **2.600 px** — o mesmo teto do OCR no servidor (`_LADO_MAXIMO_FOTO`) —, até 60 por envio. `?docId=` acrescenta no fim | `app/fotos.tsx` |
| Texto / link | `?modo=texto\|link` | `app/adicionar.tsx` |
| Leitor | Capítulo pelo **trecho** (`src/lib/capitulo.ts`, mesma lógica da web) · menu **⋯**: marcadores com nota, IA, acrescentar páginas, baixar, renomear · timer para dormir (minutos ou fim do capítulo; some sem sumário) · retoma no ponto salvo **dentro** do trecho | `app/reader/[id].tsx` |
| IA | Resumo · Perguntar · Quiz · Podcast, do livro ou do capítulo (`paginas:A-B`) | `app/ia/[id].tsx` |
| Offline | Áudio do livro em `documentDirectory/echo/<id>/` + `livro.json` (voz, marcas de tempo, detalhe e sumário). O player usa o arquivo **só se a voz bate** | `src/lib/offline.ts` |

- 🚨 **O podcast toca no MESMO player do livro.** `tocarAvulso` guarda a posição do livro; sair da tela da IA encerra o podcast e o leitor recarrega o trecho no ponto em que estava. O avanço automático e o salvar progresso **ignoram** o player enquanto há áudio avulso — sem isso o fim do podcast recomeçava o livro e a posição do podcast era gravada como a do livro.
- 🚨 **Alert, seletor de arquivo e câmera não abrem enquanto um Modal sai de cena** (a chamada some, sem erro). Toda ação que nasce numa folha espera ~380 ms (`depoisDeFechar`).
- 🚨 **Envio multipart:** no iPhone o `FormData` leva `{uri, name, type}` e o React Native põe a fronteira; no navegador isso vira o texto `[object Object]` (422). `formulario()` em `api.ts` trata os dois.
- **Testar na web** (só para provar telas, não vai para o build): servidor local + `npx expo start --web` com um `metro.config.js` temporário que troca `expo-secure-store` por `localStorage`, e o Chromium com `--disable-web-security` desviando `echo.hovio.com.br` para o local. 🚨 O `npx expo install X -- --no-save` **grava** no package.json mesmo assim — desinstalar e comparar o lockfile com a main antes do commit. 🚨 O Metro no Windows pode servir pacote velho depois de editar: conferir o código no `.bundle` ou subir com `--clear`. 🚨 **edge-tts 7.2.8 já leva 403 da Microsoft** (medido 21/12 na máquina local; a produção está na 7.3.1 do `requirements.txt` e gera voz) — servidor local com voz quebrada é versão velha, não código.
- 🚨 **O build 11 NÃO foi ao TestFlight**: uma revisão independente achou defeitos, corrigidos no build 12 —
  - **sem rede a voz nascia Antonio** (o `getVoices` falha) e o livro baixado em outra voz não achava os próprios arquivos: o leitor usa a voz do `livro.json` até a conta responder, e o primeiro play espera a voz da conta até 1,5 s;
  - **livro `acrescentando` ficava trancado** na biblioteca: `estaLegivel` (pronto **ou** acrescentando) abre e continua;
  - **download** com 30 s e sem nova tentativa: cada trecho tem **120 s e 3 tentativas** (`baixarTrecho`), arquivo pela metade é apagado;
  - **timer de minutos** vencido deixava uma faixa terminada carregada: o leitor checa `timerVencido()` no avanço e para no mesmo caminho do fim de capítulo (a checagem saiu de `avancarTrecho`);
  - tocar numa palavra deixava a página **surda** (carregando preso no caminho rápido) → `finally`; sem rede, toca a página do começo;
  - **trocar de voz pausado dava play sozinho**; baixar com outro livro baixando prendia o rótulo; apagar não cancelava o download em curso;
  - **podcast recomeçava** ao trocar de aba (`avulsoAtual()` lembra qual está carregado; fim → volta ao 0) e o **Perguntar mandava as respostas de erro como histórico** (`erro: true` fica fora — provado com controle negativo);
  - a galeria **não pede mais permissão** (o seletor do iOS só entrega o que a pessoa escolhe) e as imagens reduzidas soltam a memória nativa (`release()`).
- 🚨 **O build 12 também ficou retido** (segunda revisão independente, 21/12) — corrigido no 13:
  - **«Continuar» do podcast morto**: `pararAvulso` esvaziava o player mas guardava a URL; voltar à IA mostrava «Continuar» e o play caía numa fila vazia. Hoje `pararAvulso` zera a URL e o botão confere a fila (`avulsoNaFila`), o que também cobre o Stop da tela de bloqueio;
  - **trocar de voz pausado deixava a voz VELHA no player**: AirPods/tela de bloqueio retomavam nela e, no fim do trecho, a leitura parava (`nextIdx = 0`). Hoje carrega a voz nova **sem dar play** (`playChunk(idx, ms, false)` → `loadAndPlay(..., tocar=false)`). Seguro porque o SwiftAudioEx 1.1.0 aplica `rate` só com `playWhenReady` (`avPlayer.rate = playWhenReady ? _rate : 0`) — conferido na fonte;
  - **cancelar o download** agora vale entre as tentativas, 4xx não se repete (um 401 mandava ao login a cada tentativa) e apagar no meio termina calado (`cancelarDownload(true)`), sem recriar o manifesto em memória;
  - 🚨 **`saveProgress` mandava posição fracionada** (1219.311) e o servidor devolvia 422, engolido pelo `.catch` — o progresso não salvava ao trocar de voz. **Já existia na main.** Hoje arredonda na origem;
  - toque na palavra usa as marcas da voz que vai tocar (do aparelho se baixado) e não guarda mapa vazio.
- **O build 13 também ficou retido** (terceira rodada, revisão sem bloqueio mas com dois defeitos baratos) — corrigido no 14:
  - 🚨 **duas trocas de voz seguidas com o livro PAUSADO davam play do início do trecho**: a 2ª chegava com a 1ª carregando, lia `isLoadingAudio` como «tocando» e `posMs` (0 durante a carga). Hoje a 2ª **herda o alvo da carga em voo** (`cargaEmVooRef`: trecho, ponto e se toca); sem carga em voo, «carregando no player» só conta como tocando se `getPlayWhenReady()`; e escolher a mesma voz não faz nada;
  - 🚨 **o mapa palavra → ponto é por VOZ** e não era limpo na troca (a pré-carga ainda pedia sem voz): tocar numa palavra depois de trocar a voz caía segundos ao lado. Hoje a troca limpa `pageTimings`, a pré-carga usa a voz atual (e o aparelho, se baixado) e descarta o resultado se a voz mudou no meio;
  - download: cancelar durante a última tentativa diz «Parado em…», 408/429 tentam de novo, e apagar o livro só para o download **depois** que o servidor apagou.
- 🚨 **Envio recusado com «A required Apple agreement is missing or has expired»** (21/12): a Apple emitiu licença nova do programa (29/10/2026) e o envio parou até o **titular da conta** aceitar — em developer.apple.com/account (licença) e appstoreconnect.apple.com/business (acordo de apps gratuitos; o de apps PAGOS não é preciso para TestFlight). Fica no Chrome «Central Fleet» (appcentralfleet@). Depois de aceitar, a Apple levou **~15 min** para liberar. Diagnóstico: com a chave do `eas.json`, `GET /v1/apps/6815933331` devolve 403 `FORBIDDEN.REQUIRED_AGREEMENTS_MISSING_OR_EXPIRED` enquanto não propagou, e 200 quando liberou.
- **Testes na web que provam essas correções** (todos com controle negativo — o código antigo FALHA neles): podcast sai e volta (9/9), voz trocada pausada (8/8), troca dupla + toque na palavra (9/9, com a 1ª voz atrasada 3,5 s de propósito), histórico do Perguntar (16/16). 🚨 Trecho de teste curto (5 s) **termina sozinho** — «está pausado» se prova pela posição IGUAL à de antes, não só pelo ícone; e zerar o progresso antes de cada rodada (a retomada cai perto do fim). 🚨 No navegador o player **não põe `<audio>` na página**: medir «está tocando» pela posição que anda, nunca por `audio.paused`. 🚨 Com «Tocando agora» aberto, o ícone de play da barra pequena continua «visível» para o Playwright, mas coberto — clicar no **último**.
- 🚨 **`validar_fluxo.py` mentia**: o limpador de comentários por regex lia `'*/*'` (o tipo do seletor de arquivo) como início de bloco e apagava código até o próximo `*/` — o mapa saía sem as navegações da biblioteca. Hoje é um leitor de caracteres que respeita aspas.

### Padrão da Apple (21/12/2026 — build 15)

Pedido do dono: *«está muito feio, faça seguir o padrão de desenvolvimento da Apple»*. Só a camada visual mudou; áudio, voz, download, timer, podcast e IA são os mesmos (todos os testes de regressão da web passam de novo).

| Peça | O que é | Arquivo |
|---|---|---|
| Tema | Cores do **sistema** da Apple: fundo agrupado `#F2F2F7`/`#000`, célula `#FFF`/`#1C1C1E`, rótulo secundário `#6C6C70` (contraste aumentado). Os nomes antigos (`ink`, `slate`, `cloud`…) continuam, mapeados | `src/lib/theme.ts` |
| Símbolos | **SF Symbols** no iPhone (`expo-symbols`); na web, desenho SVG próprio por nome. O nome é tipado — nome que não existe não compila | `src/components/Simbolo.tsx` |
| Kit | `BotaoVidro` (círculo de vidro) · `Botao` (cápsula: preenchido/tingido/cinza/texto) · `Secao`+`Celula` (lista agrupada, ícone em quadradinho colorido) · `Segmentado` (o controle **nativo**) · `BarraTopo` (título pequeno + desfoque surgem ao rolar) · `TituloGrande` · `Capa` (sem capa, gradiente pelo título) | `src/components/ios.tsx` |
| Abas | **Biblioteca · Ajustes** numa cápsula de vidro + **Buscar** num círculo à parte (iOS 26). O botão flutuante `MenuBolha` saiu. «Sair» só nos Ajustes | `src/components/BarraAbas.tsx`, `app/(abas)/_layout.tsx` |
| Folhas | Flutuam com margem e canto de 36, puxador, ✕ num círculo de 30 com alvo de 44. `fundo="agrupado"` para menus em lista | `src/components/Folha.tsx` |
| Biblioteca | Grade de capas, cartão «Continuar» com barra, `…` em cada livro; opções em **ActionSheetIOS**; o título também abre o livro | `app/(abas)/index.tsx` |
| Leitor / IA | Barra com `BotaoVidro`, Páginas\|Texto e as abas da IA no segmentado nativo, quiz com ✓/✗ do sistema | `app/reader/[id].tsx`, `app/ia/[id].tsx` |
| Player | Cápsula que segue o tema; «Tocando agora» com capa em retrato e Velocidade · Voz · Timer embaixo | `src/components/PlayerBar.tsx` |

- 🚨 **Reabrir o MESMO livro com o áudio tocando parava a leitura no fim do trecho** (defeito antigo, achado na revisão do build 14). O leitor guardava «qual trecho está no player» numa ref, que morre no desmonte: o leitor novo achava o player vazio, o avanço via `nextIdx = 0` e parava — e «Pausar» recarregava o trecho e seguia tocando. Hoje o trecho fica marcado **fora da árvore** (`marcarLivroNoPlayer` em `player.ts`) e o leitor novo o **adota** (`trechoAdotavel`) só se a faixa ativa for a mesma URL; todo lugar que larga o trecho chama `esquecerTrecho()`. As marcas palavra → tempo vêm da voz **com que o trecho foi carregado**, e a **velocidade** também vem do player (`taxaAtual()`; o `getRate` do AVPlayer diz 0 quando pausado) — sem isso o leitor reaberto mostrava 1× com o áudio a 1,5× e o trecho seguinte carregava em 1×. O leitor também **ouve** as marcações (`ouvirLivroNoPlayer`): o avanço do leitor já desmontado pode terminar de carregar o trecho seguinte depois da adoção. Teste: `teste_reabrir.js` (10/10; com a adoção desligada falha em «avança para o 1», sem a velocidade falha em «continua 1,5×»).
- 🚨 **Na web, um glifo depois de um vidro `position:absolute` some** (pinta por baixo). O símbolo do `BotaoVidro` vai numa `View` própria. No iPhone não acontece — por isso só a prova na web pega.
- 🚨 **O desfoque animado da `BarraTopo` só existe no iOS**: na web o `animatedProps` não chega ao `BlurView`, e a barra nascia desfocada com a rolagem em 0. Fora do iOS é um véu de cor.
- 🚨 **`expo-symbols` e o segmentado são módulos NATIVOS novos**: JS novo sobre binário velho (OTA, dev-client antigo) quebra — `SymbolModule` é exigido no import. Precisa de build nativo.
- As abas anunciam papel `tab` e `selected` ao VoiceOver (`Toque` ganhou `papel`/`selecionado`); a aba Buscar não remonta, então o foco no campo vem de `useFocusEffect` (só com o campo vazio).
- 🚨 **O segmentado nativo não aceita rótulo por segmento**: o leitor de tela lê o texto do segmento («Este capítulo»). Testes procuram `text="…"`, não `aria-label`.
- 🚨 `validar_fluxo.py` tira o grupo `(abas)/` da rota (`app/(abas)/buscar.tsx` é `/buscar`); `auditar.py` trata como botão todo estilo com «fechar» no nome — o círculo desenhado de 30 se chama `circuloDoX`, o alvo é `fecharAlvo` (44).
- Testes da web atualizados para os nomes novos (`*_v2.js`): o botão do mini player agora diz capítulo e página antes de «Abrir Tocando agora» (seletor `*=`), play/pausa por `aria-label="Tocar"/"Pausar"` (o desenho do ícone mudou), cartão de erro mostra a frase do servidor + «Não deu certo».

### Três temas e o desenho da Apple (21/12/2026 — build 16)

O dono achou o build 15 «muito feio» e escolheu, num quadro com três direções (artifact `AATtj7LzoKnxNQKByCGVWZ`), a **Vidro**. Pediu também que os outros temas ficassem escolhíveis e que os ajustes saíssem da barra de baixo para o avatar, «como a Apple faria».

| Peça | O que é | Arquivo |
|---|---|---|
| Temas | **Vidro** (padrão, lilás `#5B43C8`), **Papel** (papel, serifa Newsreader, terracota) e **Noite** (preto, âmbar), mais **Automático** (Vidro de dia, Noite à noite). As paletas têm os MESMOS nomes, e `useVisual()` traz o que muda além da cor: acento, realce da frase e da palavra, serifa, estilo de capa | `src/lib/theme.ts`, `src/lib/aparencia.ts` |
| Abas | A barra é a **nativa** (`expo-router/unstable-native-tabs`): Início · Biblioteca · Buscar (`role="search"`, o círculo de lupa do iOS 26). A barra desenhada à mão (`BarraAbas`) saiu. O portão de login mora no layout das abas | `app/(abas)/_layout.tsx` |
| Conta | Folha modal aberta pelo **avatar** no canto do título: perfil, Aparência (miniaturas + Automático), Voz da leitura (tela própria), Sair, versão. A aba Ajustes acabou | `app/conta/` |
| Início × Biblioteca | Início: saudação, cartão «Continuar ouvindo» na cor do livro com placa de vidro, fileira de recentes. Biblioteca: filtros em pílula (só os que separam algo) e grade de 3. A lógica comum (abrir, opções, adicionar, sem conexão) está num lugar só | `app/(abas)/index.tsx`, `app/(abas)/biblioteca.tsx`, `src/lib/biblioteca.tsx` |
| Capas | Desenhadas: bloco de cor com círculos (Vidro) ou capa de livro com moldura e serifa itálica (Papel/Noite). A imagem real só vai quando a 1ª página provavelmente É capa (`temCapaDeLivro`: EPUB ou PDF com 30+ páginas) | `src/components/ios.tsx`, `src/lib/api.ts` |
| Leitor | Texto em cartão (Vidro), no papel em serifa 20/32 (Papel) ou no escuro (Noite); frase em `v.frase` e PALAVRA falada em `v.palavra` | `app/reader/[id].tsx` |
| Player | Mini player em 3 andares no Vidro (velocidade e voz direto na cápsula); «Tocando agora» na cor do livro com placa de vidro e 4 pílulas (Velocidade, Voz, Timer, Capítulos) | `src/components/PlayerBar.tsx` |

- 🚨 **O que o iOS desenha sozinho (abas, menus, folha de ações, alertas, teclado) segue o claro/escuro da JANELA**, não as nossas cores. `aparencia.ts` força a janela com `Appearance.setColorScheme` (Noite = dark, Vidro/Papel = light, Automático = sistema). Sem isso, Noite com o iPhone no claro abria menu branco sobre tela preta.
- 🚨 **O tema é lido ANTES da 1ª tela** (`SplashScreen.preventAutoHideAsync` até fontes + tema): sem isso, quem usa Noite via um lampejo do Vidro a cada abertura.
- 🚨 **Metadado de autor mente**: um .docx gerado por script diz «python-docx». `autorDe()` só deixa passar nome de gente (2+ palavras, sem número, sem assinatura de programa).
- 🚨 **Branco sobre capa colorida**: a 1ª paleta das capas do Vidro dava 3,7:1 (medido). As cores foram escurecidas para ≥ 4,9:1 e o texto pequeno sobre cor vai em branco CHEIO (a 80% caía abaixo de 4,5).
- 🚨 **Sair esvazia o cache** (`qc.clear()`): o avatar e a voz são consultas com cache, e entrar com outra conta em menos de 5 min mostrava o nome da anterior. ⚠️ *Corrigido no build 17:* dizíamos «também no 401», e só o 401 da LISTA limpava — o login depois de sessão vencida mostrava livros, nome e e-mail da conta anterior. Agora o login faz `qc.resetQueries()`.
- 🚨 Na web, `flex: 0` com largura vira `flex-basis: 0%` e zerou os cartões da fileira de recentes. Com largura fixa, não ponha flex.
- `CFBundleDevelopmentRegion: pt-BR` + `CFBundleAllowMixedLocalizations` no `app.json`: os textos do próprio sistema (a lupa, «Cancelar» dos menus) saem em português. Só vale com build nativo.
- Na web de teste a barra de abas nativa aparece no ALTO (é o desenho web do expo-router). No iPhone ela é a barra de baixo.
- Testes da web: `teste_app_web_v3.js` (51/51, com controle: fundo do Vidro `#F6F5FA` → Papel `#F7F3EC`), `teste_reabrir_v2.js` 10/10, `teste_voz_v2.js` 8/8, `teste_voz2_v2.js` 9/9, `teste_acrescentando_v2.js` 5/5 (pede o livro em «acrescentando» no banco local antes), IA 13/13, histórico 16/16, podcast 9/9. As pílulas de Velocidade/Voz agora existem também no mini player: no «Tocando agora» o seletor é `.last()`.

### Build 17 (21/12/2026) — o login, que três caminhos quebravam
Achado ao «garantir a jornada inteira» do build 16. Nenhum dos três nasceu no 16; todos medidos antes e depois.
- 🚨 **Senha errada apagava o e-mail e a senha.** O interceptor de 401 tratava o 401 do PRÓPRIO login como sessão vencida e fazia `replace('/login')` em quem já estava lá: a tela remontava. Agora `/api/auth/login|register` fica de fora.
- 🚨 **Depois de sessão vencida, quem entrava via a conta anterior** (livros, «Boa tarde, Teste», e-mail na Conta — medido 3,4 s depois). Só o 401 da LISTA esvaziava o cache; um 401 vindo do leitor não. O login agora faz `qc.resetQueries()` e fecha o que ficou por baixo (`dismissAll` + `replace('/')`).
- 🚨 **Login travado**: com um livro aberto por cima das abas e outro em «processando», a lista montada por baixo consultava a cada 2 s → **15 respostas 401 em 7 s**, cada uma remontando o login e apagando o que se digitava. Agora `irParaLogin()` (api.ts) desvia UMA vez, fecha o que está por cima e troca as abas pelo login. A trava solta ao entrar e quando o login sai de cena sem ninguém entrar (`liberarDesvio()` no desmonte) — senão, voltando por gesto da Conta, nada levaria mais ao login.
- **401 atrasado** (pedido com o token velho que volta depois de entrar) não apaga mais o token novo: compara o `Authorization` do pedido com o token atual.
- **Teste no simulador da EAS precisa de plano pago** (`maestro_test jobs requires a paid plan`). Os fluxos estão prontos em `mobile/.maestro/` (7 etapas, desenho do build 16) e o workflow só de verificação em `.eas/workflows/verificar-jornada.yml`; a conta de teste `maestro@discoo.test` existe em produção com 1 PDF.
- Testes da web: `teste_jornada_restante.js` 38/38 (Ver tudo, busca → trecho, capítulos, Texto|Páginas, Link, Automático claro/escuro, sessão vencida, senha errada, troca de conta) + bateria anterior inteira 121/121. Renomear/apagar/tentar de novo usam folha nativa do iOS (na web `Alert` não faz nada): o código é idêntico ao do build 15, linha a linha.

## Arquitetura

```
Echo/
├── main.py              # FastAPI (rotas, upload, player, audio, auth)
├── docker-compose.yml   # Container + volume + Traefik labels
├── Dockerfile           # Python 3.13-slim, porta 8095
├── src/
│   ├── database.py      # SQLite (users, sessions, documents, chunks, progress, marcadores, ia_resultados)
│   ├── importar.py      # Entrada de qualquer formato → PDF (Word, EPUB, texto, web, nuvem, fotos+OCR)
│   ├── ia.py            # IA pelo SDK da Anthropic (resumo, perguntar, quiz, podcast)
│   ├── pdf_parser.py    # PyMuPDF — extração, chunking (corta nos títulos do sumário), cover, pages, TOC, words
│   └── tts_service.py   # Edge TTS (cache MP3, word boundaries, trecho em pedaços paralelos) + Kokoro + vozes de 6 idiomas
├── scripts/conferir_ocr.py  # Roda no BUILD: sem OCR lendo, a imagem não sobe
├── static/
│   ├── index.html       # App (biblioteca + reader + player + settings)
│   ├── login.html       # Login (token-based)
│   ├── register.html    # Registro
│   └── landing.html     # Landing page
└── data/                # Volume persistente (/app/data)
    ├── echo.db          # SQLite (WAL mode)
    ├── uploads/         # PDFs (o original, ou o PDF que o Echo gerou na entrada)
    │   └── entrada/{id}/ # O que chegou, até virar PDF (meta.json + 0000.bin…) — some no fim
    ├── audio/           # MP3 cache + .json word boundaries
    ├── covers/          # PNG da capa (primeira página, 400px)
    └── pages/{doc_id}/  # PNGs renderizados por página (800px)
```

## Auth

- **Método primário:** Bearer token via `Authorization` header
- **Token armazenado em:** `localStorage('echo_token')` no browser
- **Fallback:** Cookie `echo_session` (httponly, samesite=lax)
- **Login:** `POST /api/auth/login` retorna `{ ok, name, token }` no body
- **Sem redirects server-side:** /app e /login sempre servem HTML, JS controla auth
- **Fetch interceptor:** index.html injeta `Authorization: Bearer` em todas chamadas `/api/`

### Propriedade dos documentos (corrigido em 08/2026)

Até 08/2026 a tabela `documents` **não tinha coluna de dono** e as rotas de
documento não pediam sessão: um `curl` sem token listava e apagava a biblioteca
de todo mundo. Hoje:

- `documents.user_id` e `reading_progress(user_id, document_id)` — migração
  idempotente em `src/database.py` (`ALTER TABLE` guardado por `PRAGMA
  table_info`; `reading_progress` foi recriada porque SQLite não troca PK).
- Documentos legados (sem dono) são adotados pelo **usuário mais antigo** no
  primeiro boot. Órfão nunca é apagado nem escondido.
- 🚨 **Mídia se autentica pelo COOKIE, não pelo Bearer.** `<img>`, `<audio>` e o
  PDF.js não conseguem mandar header `Authorization` — quem carrega capa,
  página PNG, MP3 e PDF é o navegador, e ele leva sozinho o cookie httponly
  `echo_session` por ser mesma origem. Exigir Bearer nessas rotas quebra o app
  inteiro. URL assinada foi descartada: seria um segundo tipo de credencial e
  colocaria token dentro da URL (log, histórico, Referer, cache de CDN).
- No **mobile não há cookie**: lá vai o mesmo Bearer por header — `expo-image`
  aceita `headers` no `source` e o `react-native-track-player` na track
  (`authHeaders()` em `mobile/src/lib/api.ts`).
- Toda resposta de mídia sai com `Cache-Control: private, no-store` — sem isso a
  Cloudflare cachearia os `.png` pela extensão e entregaria a capa de um
  usuário para outro, com a rota já protegida.
- `POST /api/auth/register` **não sobrescreve conta existente** (devolve 409).
  Antes chamava `create_or_update_user`: quem soubesse o e-mail de alguém
  trocava a senha da vítima e entrava na conta dela.
- Testes: `pytest tests/ -q` (deps em `requirements-dev.txt`).

### Cadastro fechado por padrão (08/2026)

Qualquer pessoa criava conta em `echo.hovio.com.br` e gastava disco e CPU com
upload e TTS. Agora quem manda é a env **`ECHO_CADASTRO`**, e **sem ela o
cadastro fica FECHADO** — em produção ela não está definida, então ninguém abre
conta nova. **Login não é afetado: quem já tem conta entra normalmente.**

| `ECHO_CADASTRO` | O que acontece |
|---|---|
| ausente / `fechado` | `POST /api/auth/register` devolve **403** com frase explicando |
| `convite` | exige `codigo` igual a **`ECHO_CONVITE_CODIGO`** (env vazia = ninguém entra) |
| `aberto` | como era antes |

`GET /api/auth/cadastro-status` é público e diz o modo — o `register.html`
pergunta antes de desenhar o formulário: com o cadastro fechado ele **esconde o
formulário e mostra a frase**, em vez de deixar a pessoa digitar tudo para levar
um 403 seco; no modo convite ele mostra o campo do código.

**🔑 Como criar uma conta depois (dois caminhos, sem trancar ninguém para fora):**

1. **Sem redeploy** — direto no container, o mais rápido:
   ```bash
   ssh root@46.224.220.223
   C=$(docker ps --filter name=iws04 --format '{{.Names}}' | head -1)
   docker exec -i $C python -c "from src.database import create_user; print(create_user('Nome da Pessoa','email@dominio','senhaSegura'))"
   ```
   Imprime o `user_id`. Se o e-mail já existir, imprime `None` (não sobrescreve).
2. **Por convite, pelo Coolify** — adicionar `ECHO_CADASTRO=convite` e
   `ECHO_CONVITE_CODIGO=<código>` nas env vars do app `iws04g0kow8w44o40ocsw4s0`,
   redeploy, mandar o código para a pessoa, e depois voltar `ECHO_CADASTRO`
   para `fechado` (ou remover a env) e redeployar.

### Sessão com prazo (08/2026)

Antes nenhuma sessão vencia — eram 49 tokens vivos, e um token vazado valia para
sempre. Agora: **30 dias com janela deslizante** (`ECHO_SESSAO_DIAS` muda o
prazo). O uso renova, então quem lê todo dia nunca é deslogado.

- A validação acontece na **leitura** da sessão (`get_user_by_session`), não só
  na criação: é o único ponto por onde toda requisição autenticada passa.
- Renovação com no máximo **uma escrita por dia** por sessão.
- Sessão vencida sai do banco na hora, e o **401 devolve `Set-Cookie` apagando o
  `echo_session`** — senão o navegador segue mandando credencial que o servidor
  recusa, e a tela não sabe explicar (o limbo clássico de sessão expirada).
- Web e mobile mandam para o **login** ao receber 401 (interceptor de `fetch` no
  `index.html`, interceptor do axios em `mobile/src/lib/api.ts`).
- 🚨 **As sessões que já existiam ganharam prazo a partir da migração, não do
  `created_at`.** Contar do `created_at` deslogaria o dono da web e do app no
  segundo do deploy — quase todas passavam de 30 dias. Contando de agora, o
  risco antigo morre igual, só que sem derrubar ninguém no meio da leitura.

### Vozes (4 pt-BR, escolha por conta)

`VOZES_PT_BR` em `src/tts_service.py` — **Francisca**, **Antônio**, **Thalita**.
As de Portugal (`pt-PT-*`) ficam de fora: sotaque europeu se ouve na hora. A
lista sai da constante, não da API do Edge, para a tela não depender de rede
nem oferecer voz que o resto do código recusa (`voz_valida()`).

- A escolha vive em **`users.voice`** (migração idempotente), não em
  `localStorage` — o dono quer a mesma voz na web e no app, e quer que ela
  sobreviva ao logout.
- Trocável **durante a leitura**: botão ao lado da velocidade, no player
  (web: `cycleVoice()`; mobile: folha de seleção igual à de velocidade).
- 🚨 **A voz entra na chave do cache de áudio.** O arquivo é
  `{chunk_id}_{md5(texto:voz:rate:pitch)}.mp3` (+ o `.json` de word boundaries,
  que muda junto). Sem a voz na chave, trocar de voz continuaria tocando o MP3
  antigo e pareceria que a troca não funciona — quando o errado é o cache.
- 🚨 **Trocar de voz não apaga nada**: voltar para a voz anterior reaproveita o
  MP3 que já existia (`cached: true`). Quem apaga tudo é só o DELETE do
  documento, e ele varre `{chunk_id}_*` para não deixar MP3 órfão de outra voz.
- 🚨 Ao trocar de voz o front **limpa o prefetch**: os próximos trechos já
  tinham sido baixados na voz antiga.

#### Dora — a 4ª voz, pelo Kokoro (09/2026)

Dois motores convivem. `kokoro:pf_dora` é servida pelo container **`kokoro-tts`
que já roda para o Tier Agent** (5 GB / 6 vCPU, rede `coolify`) — RAM extra
zero, custo zero, sem chave.

| | edge-tts | Kokoro (Dora) |
|---|---|---|
| trecho de ~1.000 caracteres | **~4 s** (até 21/10/2026 — ver abaixo) | 12–20 s |
| marcação de palavra | aproximada | **1 para 1, exata** |

- 🚨 **A marcação do Kokoro é MELHOR.** `/dev/captioned_speech` devolve uma
  marcação por palavra, na grafia exata do texto: medido 177 para 177, e o
  `boundaryToWordMap` sai **identidade**. O `WordBoundary` do Edge não casa
  1 para 1 (89 para ~100 palavras, 12 delas de um caractere) e obriga o front
  a casar por aproximação com janela de 15.
- 🚨 **A resposta é NDJSON**, não um JSON só: áudio em base64 pedaço a pedaço,
  marcações espalhadas pelas linhas. `json.loads()` no corpo inteiro estoura
  com «Extra data». O concatenado toca: 63,5 s de áudio com a última marcação
  em 62,6 s.
- 🚨 **Sem `KOKORO_URL` a voz não é oferecida E não é aceita** — quem escolheu
  a Dora antes de o motor sair do ar volta para a padrão e continua ouvindo,
  em vez de tomar erro a cada trecho.
- 🚨 **O container capado morre por OOM ao paralelizar** (no Tier Agent, a
  2 GB, caiu servindo 4 frases juntas). Por isso o mesmo semáforo de
  simultâneos do Edge vale aqui, e pesa mais.
- O preço é o tempo, e ele **aparece na tela**: a voz vem com o aviso «gera
  mais devagar», dito antes de escolher. Livro de 148 trechos leva ~30 min de
  pré-geração contra ~10 min do Edge — mas é em segundo plano.
- Env no Coolify: `KOKORO_URL=http://kokoro-tts:8880` (criada nas duas faces,
  produção e preview — o Coolify limpa o `.env` a cada deploy).
- Medição completa: [memory/reference_kokoro_para_o_echo_20260923.md].
- 🚨 **O `kokoro-tts` está PARADO desde 08/10/2026** (decisão do dono, para
  liberar memória do servidor), mas a `KOKORO_URL` continua no Coolify — então
  a Dora **aparece na lista e falha** a cada trecho. Religar:
  `docker update --restart unless-stopped kokoro-tts && docker start kokoro-tts`.
  Ou tirar a env, e a Dora some da tela. ⏸️ Decisão do dono.

#### A voz parou em 22/10/2026 — duas causas, as duas corrigidas

1. **403 da Microsoft** no `wss://speech.platform.bing.com` para a `edge-tts`
   7.2.8: todo play dava 500. Já tinha acontecido com a 7.0.2 (`8d79b6e`). A
   correção é sempre **subir o pino** para a versão mais nova do PyPI → **7.3.1**
   (`11a6015`). Último áudio bom antes disso: 18/10.
2. **Lentidão por conexão.** Com a 7.3.1 a Microsoft serve cada conexão quase
   em tempo real. Mesmo trecho de 1.989 caracteres (~2 min de fala): **Thalita
   86 s · Antônio 17 s · Francisca 8 s**. O prazo era 45 s, então todo trecho
   da Thalita falhava e o botão de play ficava girando. Correção (`5a4cd30`):
   o trecho é falado **em pedaços de frase de até 500 caracteres, até 4 em
   paralelo**, e emendado — Thalita **86 s → 22,6 s**. O MP3 do Edge é CBR de
   48 kbps (6.000 bytes/s), então a duração de cada pedaço sai exata do tamanho
   e desloca as marcações de palavra dos seguintes. Cada pedaço começa num
   quadro MP3 (`fff3`), sem estalo na emenda. Prazo 45 → 90 s.
   Ajustes por env: `TTS_PEDACO_CHARS`, `TTS_PEDACOS_SIMULTANEOS`, `TTS_TIMEOUT_S`.
- 🚨 **Sintoma de cada uma**: 403 → erro 500 imediato no `POST …/audio`;
  lentidão → `TTS tentativa N/3 estourou` no log e o botão girando ~2 min.
- 🚨 O teste `test_lista_tem_exatamente_as_tres_pt_br` **falha dentro do
  container de produção** — lá existe `KOKORO_URL` e a lista tem 4 vozes. Não é
  defeito; rodar a suíte fora dele.

### Precisão da leitura — o narrador soletrava (09/2026)

O PyMuPDF devolve título com **letter-spacing** como letras soltas, e a folga
guarda a informação: **um espaço separa LETRA, dois ou mais separam PALAVRA**.

```
'T E X T O  B Í B L I C O  P A R A  M E D I T A Ç Ã O'
 ^ letra     ^^ fronteira de palavra
```

O `re.sub(r" {2,}", " ", ...)` que vinha logo depois colapsava os dois em um e
apagava a fronteira. O edge-tts recebia letras e soletrava — **medido no
narrador**: 25 unidades faladas (`['T','E','X','T','O','B',...]`) contra 4
depois da correção (`['TEXTO','BÍBLICO','PARA','MEDITAÇÃO']`), com áudio 57%
mais curto.

- **119 das 148 páginas** de "Buscando os Dons Espirituais" tinham trecho
  soletrado (618 trechos). Nos outros dois livros da biblioteca, **zero** — é
  característica do PDF, não do leitor, e por isso eles servem de controle: com
  a correção saem byte a byte idênticos.
- 🚨 **A de-soletração roda POR LINHA e ANTES de colapsar espaço.** Depois não
  dá: a fronteira já se perdeu. Mesma razão para o corte de número de página —
  a regra antiga rodava depois da junção de linhas e **nunca casava com nada**.
- 🚨 **O freio contra falso positivo é a CAIXA ALTA.** Em português "o", "a" e
  "e" são palavras; três seguidas casariam com o padrão. Só dispara em caixa
  alta ou com 5+ sinais.
- 🚨 **Cabeçalho corrente sai pela POSIÇÃO, não pela repetição** (301 leituras
  repetidas em 144 páginas). O Essencialismo repete trecho de corpo legítimo
  ('Sent', 'Acha que'): deduplicar por igualdade apagaria texto de verdade.
  Cabeçalho vive na margem (y<0,12 ou y>0,88), texto vive no miolo.
- 🚨 **`get_word_positions_on_page` junta as letras também.** O destaque no PDF
  casa aquela lista com o texto do trecho; se o texto diz "TEXTO" e a lista traz
  'T','E','X','T','O', o realce anda sozinho e erra a linha.
- ⚠️ **Limite conhecido:** a correção depende de o PDF ter deixado a folga dupla
  entre palavras. Num PDF que espaça tudo por igual, a informação não existe e
  o resultado sairia colado ("TEXTOBÍBLICO"). Não foi o caso de nenhum dos três
  livros da biblioteca. O conserto definitivo seria geométrico (`rawdict`).
- **Livro já subido** não é alcançado pela correção (o texto está em
  `chunks.text_content`): `python scripts/reprocessar_documento.py --aplicar`
  reextrai e **atualiza no lugar**, preservando `chunks.id` e, com ele, o
  progresso de leitura. Sem `--aplicar` é prévia.

### Sumário — quando o índice do PDF não é um índice (09/2026)

Editor gráfico costuma virar **cada caixa de texto** em marcador. Medido:

| livro | entradas | páginas | por página |
|---|---|---|---|
| Essencialismo | 32 | 215 | 0,15 |
| Carnegie | 43 | 294 | 0,15 |
| Dons Espirituais | **565** | 148 | **3,82** |

São 25× de separação — por isso o corte em **1,0 entrada por página** não é
chute. Reprovado o outline, o sumário é **derivado da tipografia**: 15 entradas
no lugar de 565, e os 12 capítulos batem com o sumário impresso do próprio
livro (páginas 4 e 5), que serve de conferência independente.

- Corpo de texto é medido **só nas linhas longas (40+ caracteres)** — essas são
  corpo por definição. Tomar a moda de tudo aponta para o tamanho errado em
  livro com muita legenda e infográfico.
- Título de display quebra em várias linhas ('Um Dom' / 'Para Quê?'): linhas
  seguidas, mesma página, mesmo corpo de letra e coladas na vertical são o
  **mesmo** título.
- 🚨 **`get_toc` é CACHEADO.** Derivar custa **1.702 ms** num livro de 148
  páginas contra 3 ms quando o outline serve, e a rota é `async`: sem cache,
  cada abertura do leitor travava o servidor inteiro por quase dois segundos.
- Na tela: `.toc-item.active` existia no CSS e **nunca era aplicada** — regra
  morta. Hoje o item aceso segue a leitura e a lista rola sozinha, mas **recua
  por 5s quando a mão está nela**.

### Entrada de qualquer formato (21/12/2026)

`POST /api/documents` (arquivo ou várias fotos), `/link` e `/texto` respondem **na hora** com
`status=processando`; o trabalho roda em segundo plano (`_processar` em `main.py`) e o estado fica
no documento: `processando` · `acrescentando` · `pronto` · `erro` (+ `status_detalhe` em frase,
`progresso_atual/total`). Reinício do container **retoma** o que estava no meio
(`list_documents_processing` no startup). Erro vira cartão com «Tentar de novo».

- **Tudo vira PDF na entrada** (`src/importar.py`) e segue o caminho de sempre. Word/EPUB/texto/web
  são **diagramados** em A5 (`diagramar_html`, PDF com `creator="Echo"` e sumário tirado dos títulos
  reais — por isso o `get_toc` confia no outline desses PDFs mesmo com muitos títulos por página).
- **Foto de página = OCR** com o Tesseract que vem DENTRO do PyMuPDF; a imagem só precisa do idioma
  (`tesseract-ocr-por`, link fixo em `/usr/local/share/tessdata`). Um OCR por vez
  (`asyncio.Semaphore(1)`, `OMP_THREAD_LIMIT=1`): o servidor é compartilhado. A imagem do OCR é
  **trocada pelo JPEG original** — sem isso cada página vira 5–10 MB. Medido em produção: 0,3 s/página.
  🚨 Na máquina local não há o idioma: o teste de OCR é **pulado**, e quem cobre é o build.
- **Fotos novas entram no FIM** de um livro já aberto (`POST /api/documents/{id}/paginas`, botão da
  câmera no leitor): os trechos novos numeram depois dos antigos e o resumo da IA é apagado.
- **Links:** Google Drive/Docs, OneDrive e Dropbox viram link de download (`link_direto`); planilha e
  pasta são recusadas com frase. **SSRF barrado** (`_garantir_publico`: IP privado/loopback/link-local
  em qualquer salto de redirecionamento). Página da web passa pelo `trafilatura` (menos de 200
  caracteres de texto = recusa com «use Colar texto»).
- 🚨 **`GET /api/documents` sem parâmetro esconde o que não está pronto** — o app do iPhone antigo
  abriria um livro sem trechos. A web pede `?estado=todos`. **O app novo tem de pedir também.**
- 🚨 **Cada capítulo começa um trecho** (`chunk_pages(..., titulos=sumario)`): o extrator junta a
  página num bloco só, então o corte é feito procurando o **título no texto**. Sem isso dois capítulos
  curtos dividiam o trecho e o player dizia «Capítulo 2» lendo o 1. Sem sumário os trechos saem
  **idênticos** aos de antes (conferido em 5 PDFs reais, 96 páginas).
- Velocidade 0,5×–4× · timer para dormir (minutos ou fim do capítulo — o capítulo vem do **trecho**,
  `capituloDoTrecho`, não da página) · marcadores com nota (`/api/documents/{id}/marcadores`, `/api/marcadores`).
- **Vozes:** `GET /api/voices?language=todas` traz pt-BR + en-US/en-GB/es-ES/es-MX/fr/de/it (15
  testadas; **AndrewNeural fica de fora**, deu `NoAudioReceived` duas vezes). A Dora só aparece se o
  Kokoro responder (`kokoro_disponivel`, cache 60 s) — senão cai na voz padrão.

### IA (21/12/2026) — desligada até ter chave

`src/ia.py`, **SDK oficial da Anthropic** (não OpenRouter). Liga com `ECHO_IA_CHAVE` ou
`ANTHROPIC_API_KEY` no Coolify; sem chave, as rotas respondem **503 com frase** e a aba IA diz
«ainda não está ligada». Modelo `ECHO_IA_MODELO` (padrão `claude-opus-5-5`; trocar para
`claude-haiku-5-5` é decisão do dono, por custo). Fallback do servidor para recusa ligado
(`server-side-fallback-2026-07-01` + `fallbacks="default"`).
- O livro vai no bloco de sistema com **cache** → perguntas seguidas no mesmo livro saem baratas.
- **Nunca corta o livro**: acima de 2,4 M caracteres recusa e pede um capítulo (escopo `paginas:A-B`).
- Resumo/quiz/podcast ficam guardados em `ia_resultados` (refazer só com `refazer=true`). Podcast =
  roteiro de dois apresentadores (Francisca e Antônio) gravado pelo Edge TTS.
- Custo estimado (não medido): Opus 5.5 a US$ 4/M de entrada → resumo de um livro de ~150 mil
  palavras ≈ US$ 0,60.

### Tocar com a tela apagada (09/2026)

Quatro causas independentes do mesmo sintoma ("saí da tela e parou de falar"):

1. 🚨 **`await requestAnimationFrame` no caminho do áudio.** A especificação
   manda o navegador **não servir quadro** para documento escondido: a promessa
   ficava pendurada para sempre e o `audio.src` do trecho seguinte nunca era
   atribuído. **A ordem agora é SOM PRIMEIRO, ENFEITE DEPOIS** — nada que só
   desenhe fica entre ter a URL e mandar tocar. Eram **três** ocorrências no
   arquivo; a terceira só apareceu conferindo o que subiu.
2. **Sem `navigator.mediaSession`** o sistema não reconhece a aba como
   reprodutor: nada na tela de bloqueio e menos prioridade para não ser suspensa.
3. **Um 401 em prefetch de fundo** fazia `window.location.href='/login'`: a
   página era descarregada e o `<audio>` morria junto, com o telefone no bolso.
   Hoje o aviso fica guardado e só leva ao login quando a tela volta.
4. **No mobile**, o avanço de trecho morava num hook do React — ver a seção
   Mobile acima.

## Deploy (Coolify)

- **Build pack:** `dockercompose` (docker-compose.yml)
- **Container name:** `echo-iws04g0kow8w44o40ocsw4s0-{timestamp}`
- **Coolify App UUID:** `iws04g0kow8w44o40ocsw4s0`
- **Porta:** 8095
- **Volume:** Docker named volume `iws04g0kow8w44o40ocsw4s0_echo-data` → `/app/data`
- **Rede:** `coolify` (Traefik roteia via labels no docker-compose.yml)
- **Env vars:** nenhuma obrigatória (Edge TTS é grátis). Opcionais: `ECHO_IA_CHAVE` (ou `ANTHROPIC_API_KEY`) liga a IA; `ECHO_IA_MODELO`.
- **Build:** roda `scripts/conferir_ocr.py` — se o OCR não ler a página de teste, o build falha e o container antigo segue no ar.
- **Deploy:** 🚨 **push NÃO publica.** A aplicação no Coolify é de repositório
  público (`source_id = 0`), sem webhook — medido em 22/10/2026: o último deploy
  era de **23/09** e 9 commits do mobile nunca tinham subido. Publicar = push +
  o deploy manual abaixo, e conferir que a imagem do container tem o commit
  (`docker ps --filter name=iws04g0 --format "{{.Image}}"`).
- **Deploy manual:** `curl -X POST -s "https://coolify.tier.finance/api/v1/deploy?uuid=iws04g0kow8w44o40ocsw4s0&force=true" -H "Authorization: Bearer 5|claude-deploy-token-2026"`
  (a URL antiga `apps.cloudesneper.com.br` **não resolve mais** — o `APP_URL` do Coolify é `https://coolify.tier.finance`. Acompanhar com `GET /api/v1/deployments/{deployment_uuid}`.)

### Cuidados no deploy
- Coolify pode manter container antigo rodando (rolling deploy). Verificar com: `ssh root@46.224.220.223 "docker ps | grep iws04"`
- Se dois containers, matar o antigo: `docker stop {old_id} && docker rm {old_id}`
- O volume persiste entre deploys (Docker named volume)

## API

| Método | Rota | Auth | Descrição |
|--------|------|------|-----------|
| POST | `/api/auth/login` | - | Login → retorna token |
| POST | `/api/auth/register` | - | Registro → retorna token |
| GET | `/api/auth/me` | Bearer | Info do user logado |
| POST | `/api/auth/logout` | Bearer | Destroi sessão |
| GET | `/api/auth/cadastro-status` | - | Diz se o cadastro está aberto/convite/fechado |
| POST | `/api/auth/session-cookie` | Bearer | Reemite o cookie de sessão (mídia) |
| POST | `/api/documents` | dono | Upload de arquivo (`file`) ou várias fotos (`files`) + `titulo` — responde `processando` |
| POST | `/api/documents/link` | dono | `{url, titulo}` — página da web ou arquivo de nuvem |
| POST | `/api/documents/texto` | dono | `{texto, titulo}` — texto colado |
| POST | `/api/documents/{id}/paginas` | dono | Fotos/PDF no FIM do livro (409 se processando) |
| PUT | `/api/documents/{id}` | dono | Renomear |
| POST | `/api/documents/{id}/tentar-de-novo` | dono | Refaz um documento com erro |
| GET | `/api/documents` | dono | Biblioteca — só os prontos; `?estado=todos` traz os em preparo e com erro |
| GET/POST | `/api/documents/{id}/marcadores` | dono | Marcadores do livro / marcar `{chunk_index, nota}` |
| GET | `/api/marcadores` | Bearer | Todos os marcadores da conta |
| PUT/DELETE | `/api/marcadores/{id}` | dono | Editar nota / apagar |
| GET | `/api/ia/status` | Bearer | `{ligada, modelo}` |
| GET/POST | `/api/documents/{id}/ia/{resumo\|quiz\|podcast}` | dono | Resultado guardado / gerar `{escopo, refazer}` |
| POST | `/api/documents/{id}/ia/perguntar` | dono | `{pergunta, escopo, historico}` |
| GET | `/api/documents/{id}/ia/podcast.mp3?escopo=` | dono | Áudio do podcast |
| GET | `/api/documents/{id}` | dono | Detalhes + chunks |
| DELETE | `/api/documents/{id}` | dono | Remover (limpa files) |
| GET | `/api/documents/{id}/pdf` | dono | Serve PDF original |
| GET | `/api/documents/{id}/toc` | dono | Table of contents |
| GET | `/api/documents/{id}/search?q=` | dono | Busca full-text |
| POST | `/api/documents/{id}/chunks/{i}/audio` | dono | Gerar áudio chunk |
| GET | `/api/documents/{id}/chunks/{i}/text` | dono | Texto do chunk |
| GET | `/api/documents/{id}/pages/{p}.png` | dono | Página renderizada |
| GET | `/api/documents/{id}/pages/{p}/words` | dono | Posições das palavras |
| GET | `/api/covers/{id}.png` | dono | Capa do documento |
| PUT | `/api/documents/{id}/progress` | dono | Salvar progresso (por usuário) |
| GET | `/api/voices` | Bearer/cookie | Vozes pt-BR (`?language=todas` = 6 idiomas) + a escolhida na conta |
| PUT | `/api/voices/selected` | Bearer/cookie | Troca a voz da conta |
| GET | `/api/health` | - | Health check |
| POST | `/api/admin` | `ECHO_ADMIN_KEY` | Debug/manutenção (desligado sem a env) |

**dono** = exige sessão *e* ser o dono do documento. Documento de outra pessoa
responde **404**, nunca 403 — 403 confirmaria que aquele id existe.
