# Resonance — Audio-reactive visuals

Visualizador de áudio em tempo real que analisa qualquer faixa (arquivo, microfone ou demo procedural) e renderiza 4 modos visuais diferentes em canvas — tudo reativo a BPM e bandas de frequência.

Implementa o projeto "🎶 Audio-reactive visuals" do [README principal](../README.md).

## Stack

- **Web Audio API** — `AudioContext`, `AnalyserNode` (FFT 2048), `MediaElementAudioSourceNode`, `MediaStreamAudioSourceNode`, `OscillatorNode`, `BiquadFilterNode`, `AudioBufferSourceNode`
- **Canvas 2D** — 4 renderizadores distintos, 60fps, `globalCompositeOperation: 'lighter'` para soma de glows
- **[Squeleton](https://cdn.squeleton.dev)** — layout do overlay (topbar, transport, empty state)
- **Vanilla JS** — zero dependências além da CDN do Squeleton
- Fonts: Inter + JetBrains Mono (HUD numérico)

## Features

### Fontes de áudio
- **Arquivo** — MP3, WAV, OGG, qualquer formato que o `<audio>` aceite
- **Microfone** — análise de qualquer som ambiente em tempo real
- **Demo procedural** — música gerada do zero com osciladores + ruído filtrado (pad + kick + snare + hi-hat em 118 BPM)
- **Drag-and-drop** — arraste o arquivo para qualquer lugar da janela

### Análise
- FFT de 2048 bins, separação em bandas (bass 20–250Hz · mid 250–2500Hz · high 2.5–10kHz)
- **Detecção de beat** por energia de bass + threshold adaptativo (média + 1.5σ da variância local)
- **Estimativa de BPM** pela mediana dos intervalos entre beats, com EMA para suavizar e folding para faixa 70–180
- HUD mostra bass/mid/high ao vivo + BPM detectado

### Modos de visualização
1. **Spectrum** — barras espelhadas com curva log e glow aditivo
2. **Orb** — 180 spikes radiais rotativos com core pulsante + anel emitido no beat
3. **Particles** — partículas emitidas no beat com física (velocidade + drag + gravidade), cap de 800
4. **Wave** — waveform suave com 8 echo trails acumulados

### UX
- Atalhos de teclado: `Space` (play/pause), `F` (fullscreen), `1`/`2`/`3`/`4` (modos)
- Barra de transport com seek por clique
- Toast de feedback
- Responsivo mobile (modos viram scroll horizontal)

## Como rodar

### Para arquivo + demo (não precisa de servidor)

Duplo-clique em [index.html](index.html).

### Para microfone (precisa de servidor local)

O navegador **bloqueia `getUserMedia` em `file://`** — é preciso servir via HTTP:

```bash
cd audio-reactive-visuals

# Python (qualquer versão recente)
python -m http.server 8000

# ou Node
npx serve

# ou PHP
php -S localhost:8000
```

Abra `http://localhost:8000` e o botão 🎤 funcionará.

## Estrutura

```
audio-reactive-visuals/
├── index.html     # Canvas + overlay (topbar, empty state, transport)
├── styles.css     # Identidade visual, glassmorphism, HUD, controles
├── script.js      # AudioEngine + BandAnalyzer + Renderer + App
└── README.md
```

## Arquitetura do `script.js`

Quatro classes com responsabilidades separadas:

### `AudioEngine`
Abstrai o grafo do Web Audio. Gerencia 3 fontes (`file` / `mic` / `demo`) com um `AnalyserNode` compartilhado. Lida com detalhes feios:
- Cachear `MediaElementSource` por `<audio>` (só pode ser criado uma vez)
- Desconectar o analyser do `destination` no modo mic (senão: loop de feedback)
- `resume()` em gestos do usuário (política de autoplay)

### `BandAnalyzer`
A cada frame:
- Mapeia bins do FFT → ranges de Hz (usa `sampleRate / binCount`)
- Calcula RMS de bass/mid/high
- Mantém histórico de 43 frames (~0.7s a 60fps)
- Detecta beat quando bass > `média + 1.5·σ` **e** passou >220ms do último beat (debounce)
- Estima BPM pela mediana de intervalos entre os últimos 16 beats, com folding para faixa musical

### `Renderer`
Canvas 2D com DPR-awareness. Implementa o truque clássico de trail (`fillRect` com alpha baixo em vez de `clearRect`) para motion blur barato. Cada modo usa uma composição visual diferente do mesmo sample FFT.

### `App`
Wiring. Conecta DOM ao engine, trata drag-and-drop, teclado, transport, fullscreen.

## Como validar rápido

Clica em **✦ Demo**. Dentro de 5 segundos você deve ver:
- Barras de frequência oscilando (modo Spectrum)
- HUD com Bass/Mid/High preenchendo em tempo real
- BPM estabilizando perto de **118** (BPM real da música gerada)

Se qualquer um disso não aparecer, o pipeline tem problema.

## Decisões técnicas

- **Canvas 2D em vez de WebGL/Three.js** — 2D é suficiente para manter 60fps com composição aditiva (`lighter`) e glows via `shadowBlur`. WebGL seria overkill e adicionaria 500+ linhas de boilerplate (vertex/fragment shaders, program linking, uniforms).
- **FFT 2048 em vez de maior** — equilíbrio entre resolução de frequência (≈23Hz por bin a 48kHz) e latência de análise (~43ms). FFT 4096 dobraria custo sem ganho perceptível.
- **`smoothingTimeConstant: 0.82`** — interpolação exponencial nativa do `AnalyserNode` já dá o suficiente; não precisa smoothing próprio por bin.
- **Beat detection por variância em vez de BPM por autocorrelação** — autocorrelação de FFT é mais preciso mas custa ~30ms por frame. Variance-based é O(n) e roda em frações de ms.
- **Demo procedural** em vez de hospedar MP3 — evita problema de CORS, bandwidth, licenciamento. Mostra o pipeline funcionando mesmo offline.

## Limitações conhecidas

- **Microfone não funciona em `file://`** — precisa de localhost (ver acima)
- **BPM detector pode errar** em faixas com batida irregular, muito lentas (<70) ou muito rápidas (>180) — o folding tenta corrigir mas não é infalível
- **Sem WebGL** — visualizações 3D "de verdade" (terrain, malhas) exigiriam Three.js
- **Sem suporte a múltiplas faixas / playlist** — um arquivo de cada vez
- **Sem equalizador / pré-processamento** — sinal vai direto do source para o analyser
