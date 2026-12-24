# CHANGELOG — MegaSaverPilas

## 0.3.1

### Corrigido (crítico)
- **Exportação que falhava em tudo ("Mensagem não encontrada")**: o WhatsApp Web passou a expor o `data-id` do DOM na forma CURTA (sem o prefixo `fromMe_chatId`) — o índice nunca casava e o bridge "adivinhava" chaves erradas. O `MediaIndex` agora mantém mapas por id curto **e** serializado: `getFor()` / `canonicalId()` aceitam qualquer forma e a seleção sempre guarda o id canônico real (o mesmo aceito por `downloadMedia`).
- **Bridge**: `GET_MESSAGE` ganhou varredura das 100 mensagens recentes da conversa ativa comparando o id curto real — sem adivinhação de chaves.
- **Resolver**: se o `GET_MESSAGE` falhar mas o índice conhecer o id, os metadados são reconstruídos localmente e o download segue pelo id canônico.
- **Álbuns/lotes**: linhas com 2+ miniaturas passaram a receber caixinha (antes o tipo ficava nulo = sem caixinha); cada tile da grade tem caixinha própria; o tile "+N" marca as restantes; estado parcial aparece como traço.
- **Vídeos**: detectados também por pôster + botão de play (o elemento `<video>` só existe durante a reprodução).
- **Documentos**: reconhecidos por heurística de nome com extensão (PDF, XLSX, DOCX, BIN, APK, …), além do índice e do ícone.
- **Retângulo de seleção**: funciona na página inteira (antes só começava fora de imagens/ícones/botões); clique pós-arrasto suprimido (o visualizador não abre por engano); rolagem automática nas bordas; desativado enquanto o visualizador estiver aberto.

### Adicionado
- **Caixinha no visualizador de mídia** (`ui/media-viewer-select`): com o álbum aberto, uma caixinha verde marca a mídia sendo vista — detecta o item pelo contador "n/m", pelo contexto de entrada e pelas setas de navegação.
- Índice com **refresh leve** (1ª página) periódico e sincronização por demanda quando a UI vê `data-id`s desconhecidos (mídias que acabaram de chegar).
- Diagnóstico ampliado (`getDiagnostics`): tiles de álbum e ids desconhecidos.

## 0.3.0

### Adicionado
- **Todos os tipos de mídia**: vídeos (Original / MP4 / WEBM), imagens, figurinhas e documentos — além dos áudios.
- **MediaIndex** (evolução do AudioIndex): índice de todos os tipos, detecção de lotes/álbuns (mensagens consecutivas, mesmo remetente e timestamp), estatísticas por tipo e regras de fusão.
- **VideoPipeline**: transcodificação e fusão via canvas + captureStream + MediaRecorder, com letterbox, correção de `duration` Infinity (WEBM), cancelamento e fallback quando o formato não é suportado (mantém o original com aviso).
- **Gofile** (opcional): destino Computador / Gofile / Ambos; uploader XHR com progresso + fallback pelo service worker (sem CORS); painel com link + botão Copiar.
- **Retângulo de seleção** (opt-in): limiar de 8px para não roubar cliques, Escape cancela, alternância estilo Explorer.
- **[Limpar]** na barra; contagens por tipo; ícones SVG; fusões desabilitadas com tooltip explicativo.
- Fila de processamento por tipo; validação de fusão **antes** de processar (`fusion_type_mismatch`); download direto de item único no modo Rápido; avisos não-fatais no resumo.
- ZIP organizado por tipo (`MP3/`, `VIDEOS/`, `IMAGENS/`, `DOCUMENTOS/`) + `COMBINADO/` no preset completo (opt-in); manifest com `by_type`, `batch_id`, campos de vídeo e destino; CSV com "Arquivo exportado".
- Menu de contexto com 6 ações; popup com seções Seleção / Vídeo / destino.
- Novo ícone oficial da extensão (16/32/48/128 px).

## 0.2.2

### Corrigido
- **"Seleciona mas não baixa nada"** (5 causas combinadas): trigger da barra sem `.catch`; compatibilidade `ok` exigindo apenas existência das funções; espera de 120s executando comandos num wa-js não inicializado; `downloadMedia` do dom-adapter frágil (poll único de 20s); sem caminho de upgrade.
- Erros fatais roteados à UI com **código** + botão **[Salvar log]** (diagnóstico completo).
- Bridge: falha rápida `wpp_not_ready` (45s), retentativa de mídia, normalização de `data-id`s parciais, comando `FETCH_URL` no MAIN world.
- Dom-adapter reescrito: snapshot do `<audio>` antes do clique, observação de novo player / troca de `src`, pausa automática, captura mesmo em modo degradado.
- Compatibilidade: estado `waiting` com orçamento cumulativo de 90s e watcher de upgrade DOM→wa-js (PING a cada 10s por 15 min).

## 0.2.1

### Corrigido
- **"As caixinhas não aparecem / não dá para selecionar áudios"** (5 causas combinadas): UI bloqueada atrás do compat-check de 90s; seletor de áudio restrito; dependência de `#main` + observer com `subtree:false`; caixinha cortada pelo overflow do container; sem caminho de seleção alternativo.
- UI sobe **imediatamente**; varredura global `div[data-id]`; detecção dupla (índice wa-js + sinais DOM multi-sinal); painel **≡ Lista** como seleção garantida sem DOM; barra sempre visível em modo compacto.
- `GET_COMPAT`/`PING` instantâneos (sem gate de prontidão).

## 0.2.0

- Versão inicial (escopos 0.1 + 0.2 da especificação): seleção múltipla de áudios, exportação com 5 presets, MP3 com ID3v2.3 (campos `TIT2/TPE1/TALB/TRCK/TYER/COMM/TENC` + 10 `TXXX WHATSAPP_*`), MP3 único concatenado com silêncio + índice CSV, ZIP com datas por entrada, relatórios (manifest / CSV / hashes SHA-256 / README), barra flutuante, painel de progresso com retry, menu de contexto, popup, auto-teste do pipeline e bridge MAIN↔ISOLATED com blobs via structured clone.
