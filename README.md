<p align="center">
  <img src="assets/icons/icon128.png" width="110" alt="MegaSaverPilas" />
</p>

<h1 align="center">MegaSaverPilas</h1>

<p align="center">
  <strong>Exportação em massa de mídias do WhatsApp Web — áudios, vídeos, imagens e documentos — com processamento 100% no seu navegador.</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/vers%C3%A3o-0.3.1-25D366" alt="versão 0.3.1" />
  <img src="https://img.shields.io/badge/licen%C3%A7a-MPL--2.0-blue" alt="licença MPL-2.0" />
  <img src="https://img.shields.io/badge/Chrome%20%2F%20Edge-111%2B-4285F4" alt="Chrome/Edge 111+" />
  <img src="https://img.shields.io/badge/100%25-offline-25D366" alt="100% offline" />
</p>

<p align="center">
  <img src="docs/img/selecao-simulada.png" alt="Caixinhas de seleção sobre uma conversa simulada" />
</p>

O MegaSaverPilas é uma extensão (Manifest V3) para Chrome e Edge que transforma o WhatsApp Web em uma ferramenta de exportação organizada: você **seleciona várias mídias de uma conversa** — do jeito que for mais confortável — e recebe um **ZIP estruturado**, com pastas por tipo, MP3 etiquetado, fusões, índice em CSV, hashes SHA-256 e mais.

Nada sai do seu navegador: conversões, hashes e compactação acontecem **localmente**. A única exceção é explícita: se **você** ativar o destino *Gofile*, o ZIP final é enviado ao gofile.io para gerar um link de compartilhamento.

---

## Recursos

### Seleção do seu jeito

| Forma | Como funciona |
|---|---|
| **Caixinhas** | Ao passar o mouse sobre qualquer mídia, uma caixinha verde surge ao lado dela (recebida: lado direito; enviada por você: lado esquerdo) |
| **Lotes / álbuns** | Quando alguém envia 2+ fotos ou vídeos juntos, o WhatsApp cria um álbum: a caixinha do álbum marca **o lote inteiro** e **cada foto da grade tem sua própria caixinha** — dá para escolher item a item direto no chat |
| **Dentro do álbum aberto** | Com o visualizador do WhatsApp aberto, a caixinha verde (canto superior esquerdo) marca **a mídia que está sendo vista** — navegue com as setas e vá marcando |
| **Retângulo de arrasto** (opcional) | Clique em **qualquer ponto da página**, segure e arraste: tudo que o retângulo translúcido verde cobrir fica marcado. Arraste de novo para desmarcar. Rolagem automática nas bordas |
| **Painel “≡ Mídias”** | À prova de falhas: lista **todas** as mídias da conversa (inclusive as não renderizadas na tela), com filtros por tipo (Tudo / Áudios / Vídeos / Imagens / Docs) e lotes expansíveis |
| **Importar seleção nativa** | Aproveita as mensagens que você já marcou com o recurso nativo do WhatsApp |

### Tipos suportados

- **Áudios** (inclusive gravações de voz / PTT) → MP3 com metadados ID3v2.3 completos
- **Vídeos** → Original (sem conversão), MP4 ou WEBM
- **Imagens** e **figurinhas**
- **Documentos** — PDF, XLSX, DOCX, BIN, APK e qualquer outro arquivo enviado como documento, preservando a extensão original

### Exportação

- **4 presets de ZIP** (veja a tabela de saídas abaixo) + **MP3 único** + **Vídeo único**
- **Fusão de áudios**: todos os MP3s concatenados em um único arquivo, com silêncio configurável entre eles e **índice CSV** com o início de cada gravação
- **Fusão de vídeos**: clipes em sequência em um único arquivo + índice CSV
- **Regra das fusões**: MP3 único exige seleção 100% áudios; vídeo único exige 100% vídeos; seleção mista usa os modos ZIP (os botões de fusão desabilitam e explicam o porquê)
- **Destino configurável**: Computador, **Gofile** (link público com botão Copiar) ou ambos
- **Item único no modo Rápido**: download direto, sem ZIP
- Nome de arquivo sanitizado e padronizado (`WhatsApp_<chat>_<data>`, com offset de fuso local)

### Confiabilidade

- Fila de processamento com estados visíveis por item: *baixando → hash → convertendo → pronto*
- Itens com erro **não abortam o lote** — ao final há **[Tentar novamente]**
- Erros aparecem no painel **com código** + botão **[Salvar log]** para diagnóstico
- Mídias intermediárias ficam no **IndexedDB** (não estoura a RAM em lotes grandes)
- Se o WhatsApp mudar algo interno: **modo de compatibilidade** (áudios via captura do player) e *watcher* que volta ao modo completo automaticamente
- **Auto-teste interno**: popup → *Auto-teste* valida o pipeline inteiro (decodificação → MP3 → ID3 → ZIP) sem depender do WhatsApp
- Console: `window.__MSP_DEBUG__` expõe estado, módulos, índice de mídias e log

### Integridade e provas

- **SHA-256** de cada arquivo original (calculado **antes** de qualquer conversão)
- `metadata/manifest.json` com todos os campos da exportação
- `index.csv` pronto para Excel pt-BR (BOM + `;`)
- `hashes.sha256` no formato `sha256sum`
- `README.txt` dentro do ZIP explicando a estrutura
- Princípio central: **“o original é imutável”** — conversões partem de cópias; os originais entram intactos

## Instalação

### Google Chrome

1. Baixe ou clone este repositório e gere a pasta `dist/` com `python3 build.py` — **ou** pegue o pacote pronto da página de *releases*.
2. Abra `chrome://extensions`.
3. Ative o **Modo do desenvolvedor** (canto superior direito).
4. Clique em **Carregar sem compactação** e selecione a pasta **`MegaSaverPilas`** (a que contém o `manifest.json`).
5. Pronto — fixe o ícone na barra de extensões para acesso rápido às configurações.

### Microsoft Edge

1. Abra `edge://extensions`.
2. Ative o **Modo de desenvolvedor**.
3. Clique em **Carregar descompactado** e selecione a pasta `MegaSaverPilas`.

Guia completo com atualização e solução de problemas: [INSTALAR.md](INSTALAR.md).

## Como usar

1. Abra **https://web.whatsapp.com** e entre na conversa desejada.
2. A **barra flutuante do MegaSaverPilas** aparece na parte de baixo em poucos segundos (não é preciso esperar o “pronto ✓”).
3. **Selecione as mídias** de qualquer uma das formas da tabela acima (caixinhas, lote, visualizador, retângulo, painel `≡ Mídias` ou o menu **Mais ▾ ▸ Selecionar todas as mídias visíveis**).
4. Na barra flutuante:
   - **[Exportar ZIP]** — exporta com o preset padrão (Completo)
   - **[MP3 único]** — fusão dos áudios selecionados
   - **[Vídeo único]** — fusão dos vídeos selecionados
   - **[Limpar]** — zera a seleção
   - **[Mais opções ▾]** — presets, fusões, lista, importar seleção nativa, configurações e diagnóstico
5. Acompanhe o progresso no painel; ao final, o Chrome/Edge abre o diálogo **“Salvar como”** (ou o painel mostra o link do Gofile).

Também funciona pelo **botão direito** na página:
*MegaSaverPilas ▸ Selecionar mídias (lista) / Salvar ZIP / Salvar arquivos / MP3 único / Vídeo único / Exportação completa*.

## Saídas geradas

| Exportação | Arquivo | Conteúdo |
|---|---|---|
| Rápido | `WhatsApp_<chat>_<data>.zip` | `MP3/` `VIDEOS/` `IMAGENS/` `DOCUMENTOS/` |
| Completo | `WhatsApp_<chat>_<data>.zip` | pastas por tipo + `metadata/` (manifest, CSV, hashes) |
| Preservação | `MegaSaverPilas_Export_<data>.zip` | `ORIGINAL/` + pastas por tipo + `metadata/` + `README.txt` |
| MP3 único | `Conversa_<chat>_<data>.mp3` + `.csv` | áudios concatenados + índice cronológico |
| Vídeo único | `Videos_<chat>_<data>.mp4/.webm` + `.csv` | vídeos em sequência + índice |
| Completa | `MegaSaverPilas_<chat>_<data>.zip` | tudo acima + `COMBINADO/` |

## Configurações (ícone da extensão)

- **Seleção** — retângulo de arrasto (on/off) e quais tipos recebem caixinha (áudios, vídeos, imagens, documentos)
- **Vídeo** — formato **Original / MP4 / WEBM**. A conversão acontece em **tempo real** (1 min de vídeo ≈ 1 min de processamento, aba visível); MP4 requer Chrome/Edge 126+; em Original nada é convertido
- **Exportação** — destino **Computador / Gofile / Ambos** e download direto de item único no modo Rápido

| <img src="docs/img/popup.png" width="220" alt="Popup de configurações" /> | <img src="docs/img/auto-teste.png" width="420" alt="Auto-teste do pipeline" /> |
|---|---|
| Popup de configurações | Auto-teste (decodificação → MP3 → ID3 → ZIP) |

> As capturas acima vêm do ambiente de testes automatizados (conversa simulada), sem tocar em dados reais de nenhuma conta.

## Privacidade

- Funciona **apenas** em `https://web.whatsapp.com/`
- Todo o processamento (conversões, hashes, ZIP) é **100% local**
- **Nenhum** dado, tecla, mensagem ou arquivo sai do navegador
- Único envio externo — **opt-in**: se você escolher destino *Gofile*, apenas o ZIP final é enviado ao gofile.io e um link público é gerado
- Nenhuma análise, telemetria ou coleta; todas as dependências (wa-js, JSZip, lamejs) estão empacotadas localmente — a extensão não baixa nada da internet em execução

## Requisitos

- Chrome 111+ ou Edge 111+ (Manifest V3 com content scripts no MAIN world)
- Conversão de vídeo para **MP4** requer Chrome/Edge **126+** (WEBM funciona em versões anteriores)
- A conversão/fusão de vídeo é em tempo real e exige a aba visível — para cópia imediata e sem perda, use o formato **Original**

## Desenvolvimento

Sem npm, sem bundler externo — `build.py` (Python 3, sem dependências) concatena os módulos e valida tudo:

```bash
python3 build.py     # gera dist/ + o ZIP instalável
```

Estrutura do código:

```
src/
├── content/          # mundo ISOLATED — núcleo (content.bundle.js)
│   ├── core/         # SelectionManager, MediaIndex, ProcessingQueue, ExportManager…
│   ├── audio/        # decodificação Web Audio + lamejs + joiner
│   ├── media/         # VideoPipeline (canvas + MediaRecorder), MediaStore (IndexedDB)
│   ├── exporters/     # ZIP, MP3 combinado, vídeo combinado
│   ├── reports/       # manifest.json, index.csv, hashes.sha256, README.txt
│   ├── metadata/      # ID3v2.3 + normalização
│   ├── whatsapp/     # WhatsAppAdapter: wa-js-adapter | dom-adapter + compat
│   ├── net/           # GofileUploader (XHR + fallback via service worker)
│   ├── settings/      # presets, templates de nome, sanitizer
│   ├── ui/            # barra flutuante, caixinhas, marquee, painéis, visualizador
│   └── bridge/…       # cliente do bridge MAIN↔ISOLATED
├── bridge/           # mundo MAIN — main-world-bridge.js (postMessage __mspBridge)
├── background/       # service worker + offscreen document
├── shared/           # protocolo (versões sincronizadas)
└── ui/               # popup, CSS de conteúdo, página de auto-teste
```

Testes:

| Suíte | Comando | Cobertura |
|---|---|---|
| Unit (Node) | `node scripts/test_unit.js` | 23 testes — núcleo, índice, sinais DOM, vídeo, Gofile |
| UI (navegador) | `scripts/ui-test.html` | 68 testes — caixinhas, álbuns, tiles, marquee, painéis |
| Bridge (navegador) | `scripts/bridge-test.html` | 17 testes — protocolo, download de mídia, ids curtos |
| Pipeline (navegador) | `src/ui/test-harness.html` | 18 testes — OGG real → MP3 → ID3 → ZIP |
| Service worker | `node scripts/test_sw.js` | menus de contexto e rotas |

<p>
  <img src="docs/img/testes-ui.png" alt="Suíte de testes de UI sobre conversa simulada" />
</p>

Princípios do projeto: **o original é imutável**; falhas por item nunca abortam o lote; todo erro carrega um código rastreável; se o WhatsApp mudar a estrutura interna, só a camada `whatsapp/` é ajustada — ZIP, MP3/vídeo, metadados, hashes e interface permanecem intactos.

## Licença

Código do projeto sob **Mozilla Public License 2.0** — veja [LICENSE](LICENSE).

Bibliotecas de terceiros, empacotadas localmente em `vendor/`:

| Biblioteca | Uso | Licença |
|---|---|---|
| [@wppconnect/wa-js](https://wppconnect.io/wa-js/) 4.6.0 | acesso às estruturas internas do WhatsApp Web (mundo MAIN) | Apache-2.0 |
| [JSZip](https://stuartk.com/jszip) 3.10.1 | geração dos ZIPs | MIT / GPLv3 (dual) |
| [lamejs](https://github.com/zhuker/lamejs) 1.2.1 | codificação MP3 | LGPL-3.0 |

> **Aviso**: este projeto não é afiliado, associado, endossado ou patrocinado pela WhatsApp LLC, Meta Platforms Inc. ou Microsoft. É um software independente que opera sobre a página web pública do WhatsApp no seu próprio navegador, apenas no seu dispositivo. Use de acordo com os termos de serviço das plataformas envolvidas.
