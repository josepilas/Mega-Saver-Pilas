# MegaSaverPilas 0.3.1 — Instalação no Chrome e Edge

> **Novidade da 0.3.1 — LOTES/ÁLBUNS, VÍDEOS e RETÂNGULO consertados:**
> - **Correção crítica**: o WhatsApp mudou o formato do `data-id` no DOM
>   (agora é o id CURTO) — a extensão voltou a reconhecer TODAS as mídias
>   e a exportação voltou a funcionar (o log 0.3.0 mostrava
>   “Mensagem não encontrada” em tudo);
> - **Álbuns (lotes)**: a linha do álbum tem a caixinha de lote (marca
>   todas) e **cada foto/vídeo da grade tem sua própria caixinha** — dá
>   para escolher uma a uma direto no chat; o tile “+N” marca as
>   restantes; o estado parcial (algumas marcadas) aparece como traço;
> - **Dentro do álbum aberto (visualizador)**: uma caixinha verde no canto
>   superior esquerdo marca/desmarca **a mídia sendo vista** — navegue com
>   as setas e marque uma a uma;
> - **Vídeos**: caixinha aparece também para vídeos **não reproduzidos**
>   (pôster + botão de play);
> - **Documentos** (PDF, XLSX, DOCX, BIN, APK…): reconhecidos pelo índice
>   do wa-js e por heurística de nome de arquivo;
> - **Retângulo de seleção**: agora funciona **na página inteira** (pode
>   começar o arrasto em qualquer lugar, inclusive sobre as fotos);
>   o clique normal continua funcionando e o visualizador não abre por
>   engano após um arrasto; rolagem automática nas bordas;
> - **Mensagens novas**: o índice sincroniza sozinho (leve) quando chegam
>   mídias novas com a conversa aberta.
>
> **0.3.0** — TODOS os tipos de mídia (vídeo MP4/WEBM, imagens, documentos),
> fusões MP3 único/vídeo único, Gofile, retângulo de seleção, Limpar, ZIP
> organizado por tipo, novo ícone.
> **0.2.2** — correção da exportação que não baixava nada (erros visíveis
> no painel, retentativas, captura do player no modo de compatibilidade).
> **0.2.1** — correção das caixinhas que não apareciam (UI instantânea,
> detecção dupla wa-js + DOM, painel ≡ Lista).

## Instalar no Google Chrome

1. Descompacte o ZIP em uma pasta permanente (ex.: `Documentos/MegaSaverPilas`).
   ⚠ Não apague a pasta depois — o Chrome carrega a extensão a partir dela.
2. Abra `chrome://extensions` na barra de endereço.
3. Ative o **Modo do desenvolvedor** (interruptor no canto superior direito).
4. Clique em **Carregar sem compactação** (Load unpacked).
5. Selecione a pasta `MegaSaverPilas` (a que contém o `manifest.json`).
6. Pronto — o ícone do MegaSaverPilas aparece na barra de extensões.
   Recomendável fixar (alfinete) para acesso rápido às configurações.

## Instalar no Microsoft Edge

1. Descompacte o ZIP em uma pasta permanente.
2. Abra `edge://extensions`.
3. Ative o **Modo de desenvolvedor**.
4. Clique em **Carregar descompactado**.
5. Selecione a pasta `MegaSaverPilas`.

## Como usar

1. Abra **https://web.whatsapp.com** e entre na conversa desejada.
2. A **barra flutuante do MegaSaverPilas** aparece na parte de baixo
   quase imediatamente (não é mais preciso esperar o "pronto ✓").
3. Quatro formas de selecionar mídias (áudios, vídeos, imagens, documentos):
   - **Caixinhas**: passe o mouse sobre as mensagens — a caixinha verde
     aparece ao lado da mídia (recebida: lado direito; enviada por você:
     lado esquerdo). O ícone de gradezinha indica **lote/álbum** (o clique
     marca todas as mídias do álbum); **cada tile da grade do álbum tem
     sua própria caixinha** (o tile “+N” marca as restantes);
   - **Dentro do álbum aberto**: clique num álbum para abrir o visualizador
     do WhatsApp — a caixinha verde do MegaSaverPilas (canto superior
     esquerdo) marca **a mídia que está sendo vista**; navegue com as
     setas e vá marcando uma a uma;
   - **Retângulo** (se ativado nas configurações): clique em **qualquer
     ponto da página**, segure e arraste — tudo que o retângulo verde
     cobrir fica marcado (arraste de novo para desmarcar). O arrasto
     rola o chat automaticamente quando você chega perto das bordas;
   - **≡ Mídias** (à prova de falhas): painel com **todas** as mídias da
     conversa, filtros por tipo (Tudo/Áudios/Vídeos/Imagens/Docs) e lotes
     expansíveis para escolher item a item;
   - **Mais ▾ ▸ Selecionar todas as mídias visíveis**.
4. Com mídias marcadas, use a barra flutuante:
   - **[Exportar ZIP]** — exporta com o preset padrão (Completo);
   - **[MP3 único]** — fusão dos áudios em um MP3 + índice CSV (só com
     áudios selecionados);
   - **[Vídeo único]** — fusão dos vídeos em um único vídeo + índice CSV
     (só com vídeos selecionados; conversão em tempo real);
   - **[Limpar]** — zera a seleção;
   - **[Mais opções ▾]** — Rápido / Completo / Preservação / Exportação
             completa, fusões, lista, importar seleção nativa,
             configurações e diagnóstico.
5. Acompanhe o progresso no painel (baixando → hash → convertendo → pronto).
   Itens com erro **não abortam** o lote; ao final há **[Tentar novamente]**.
   Se algo impedir a exportação, o painel mostra **o erro exato + código**
   e o botão **[Salvar log]** baixa um diagnóstico completo.
6. O Chrome abre o diálogo **"Salvar como"** para escolher onde gravar
   (ou, se o destino for Gofile, o painel mostra o **link + Copiar**).

Também funciona pelo **botão direito** sobre a página:
*MegaSaverPilas ▸ Selecionar mídias (lista) / Salvar ZIP / Salvar arquivos /
MP3 único / Vídeo único / Exportação completa*.

## Configurações novas (ícone da extensão)

- **Seleção**: retângulo de arrasto (on/off) e quais tipos recebem
  caixinha (áudios, vídeos, imagens, documentos);
- **Vídeo**: formato Original / MP4 / WEBM. A conversão acontece em
  **tempo real** (1 min de vídeo ≈ 1 min de processamento, aba visível);
  MP4 requer Chrome/Edge 126+. No formato Original nada é convertido;
- **Exportação**: destino Computador / Gofile / Ambos, e download direto
  de item único no modo Rápido.

## Saídas geradas

| Exportação | Arquivo | Conteúdo |
|---|---|---|
| Rápido | `WhatsApp_<chat>_<data>.zip` | `MP3/` `VIDEOS/` `IMAGENS/` `DOCUMENTOS/` |
| Completo | `WhatsApp_<chat>_<data>.zip` | pastas por tipo + `metadata/` (manifest, CSV, hashes) |
| Preservação | `MegaSaverPilas_Export_<data>.zip` | `ORIGINAL/` + pastas por tipo + `metadata/` + `README.txt` |
| MP3 único | `Conversa_<chat>_<data>.mp3` + `.csv` | áudios concatenados + índice cronológico |
| Vídeo único | `Videos_<chat>_<data>.mp4/.webm` + `.csv` | vídeos em sequência + índice |
| Completa | `MegaSaverPilas_<chat>_<data>.zip` | tudo acima + `COMBINADO/` |

Com destino **Gofile**, o ZIP é enviado e o painel exibe o link público.

## Solução de problemas

- **Caixinhas não aparecem em algumas mídias**: normal para mensagens que
  ainda não foram carregadas na tela — use **[≡ Mídias]**, que enxerga a
  conversa inteira via wa-js. Se NENHUMA caixinha aparecer, o painel
  **≡ Mídias** continua 100% funcional.
- **Vídeo sai sem áudio**: o navegador bloqueou a reprodução com som
  durante a conversão (política de autoplay). Interaja com a página e
  tente de novo; o painel avisa quando isso acontecer.
- **Conversão de vídeo lenta**: é em tempo real por projeto (sem ffmpeg).
  Use o formato **Original** para cópia imediata e sem perda.
- **Gofile falhou**: o painel explica o motivo e (no destino "Gofile")
  salva o ZIP no computador como rede de segurança — nada é perdido.
- **"wa-js ainda não inicializou" / espera longa em "baixando"**: a
  exportação aguarda até ~90s pelo wa-js e segue sozinha; se ele não
  subir, cada item mostra o motivo exato. Clique em **[Salvar log]** e
  envie o arquivo.
- **Aparece "modo de compatibilidade"**: o WhatsApp mudou algo interno e o
  wa-js não subiu. A exportação de ÁUDIOS segue capturando o player do
  WhatsApp (o áudio toca por 1s e pausa sozinho) — mantenha os áudios
  visíveis. Vídeos/imagens/documentos exigem o modo completo (recarregue
  a aba). Envie o log para uma correção rápida.
- **Nada aparece**: recarregue a página do WhatsApp (F5); a barra flutuante
  deve surgir em poucos segundos. Se não surgir, clique no ícone da
  extensão → *Exportar log* e envie para análise.
- **Auto-teste**: popup → *Auto-teste* valida o pipeline completo
  (decode→MP3→ID3→ZIP) sem depender do WhatsApp.
- Console da página: `window.__MSP_DEBUG__` traz estado, módulos, índice
  de mídias, suporte a vídeo e log completo.

## Atualizar a extensão

Substitua o conteúdo da pasta pela nova versão e clique em **Atualizar**
(⟳) na página `chrome://extensions`. Depois **recarregue a aba do WhatsApp (F5)** — sem isso a versão
antiga continua rodando na aba aberta.

## Privacidade

- A extensão só funciona em `https://web.whatsapp.com/`;
- Todo o processamento (conversões, hashes, ZIP) é 100% local;
- Único envio externo: **se você ativar** o destino Gofile, o ZIP final é
  enviado ao gofile.io e um link público é gerado — nada mais sai do
  navegador.

## Requisitos

- Chrome 111+ ou Edge 111+ (Manifest V3, content scripts no MAIN world);
  conversão de vídeo para MP4 requer Chrome/Edge 126+ (WEBM funciona em
  versões anteriores).
