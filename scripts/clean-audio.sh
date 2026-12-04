#!/usr/bin/env bash
# Clean up a voice track from a clip. Reads the ORIGINAL, never writes to it.
# Usage: scripts/clean-audio.sh path/to/voice.wav   -> Working/audio/voice_clean.wav  (voiceover / interview)
# Chain: rumble high-pass -> gentle FFT denoise -> mud cut / presence lift
#        -> de-ess -> measured gain to -16 LUFS + true-peak limiter at -1.5 dBTP.
set -euo pipefail
export PATH="/opt/homebrew/bin:$PATH"
cd "$(dirname "$0")/.."
src="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"; name="$(basename "${1%.*}")"
mkdir -p Working/audio
out="Working/audio/${name}_clean.wav"

pre="aformat=channel_layouts=stereo,pan=mono|c0=0.5*c0+0.5*c1,highpass=f=80:poles=2,afftdn=nr=10:nf=-42:tn=1,\
equalizer=f=250:t=q:w=1.2:g=-2.5,equalizer=f=4500:t=q:w=1.0:g=2,\
deesser=i=0.35:m=0.5:f=0.5,pan=stereo|c0=c0|c1=c0"

# Pass 1: measure loudness after the clean-up chain
measured=$(ffmpeg -nostdin -hide_banner -i "$src" -map 0:a:0 -af "$pre,ebur128" -f null - 2>&1 \
  | grep -A3 'Integrated loudness' | grep ' I:' | awk '{print $2}')
gain=$(echo "-16 - ($measured)" | bc -l)

# Pass 2: apply the exact gain, then a true-peak limiter at -1.5 dBTP
ffmpeg -nostdin -hide_banner -loglevel error -y -i "$src" -map 0:a:0 \
  -af "$pre,volume=${gain}dB,aresample=192000,alimiter=limit=-1.5dB:level=false:attack=5:release=60,aresample=48000" \
  -c:a pcm_s24le "$out"
echo "$out"
