#!/usr/bin/env bash
# Generates the template's cinematic sound effects from scratch (no third-party samples, no licensing).
set -euo pipefail
export PATH="/opt/homebrew/bin:$PATH"
cd "$(dirname "$0")/.."
mkdir -p Brand/sfx
f() { ffmpeg -nostdin -loglevel error -y "$@"; }
# whoosh: swept band-passed noise, swells then tails off (for whip pans)
f -f lavfi -i "anoisesrc=color=pink:duration=0.7:sample_rate=48000:amplitude=0.7" \
  -af "highpass=f=200,lowpass=f=7000,bandpass=f=1100:width_type=o:w=2.5,afade=t=in:st=0:d=0.3:curve=qsin,afade=t=out:st=0.3:d=0.4:curve=exp,volume=6,aformat=channel_layouts=stereo" Brand/sfx/whoosh.wav
# impact: deep sub thump + noise crack, long-ish decay (flash cuts, title slams)
f -f lavfi -i "aevalsrc='0.9*sin(2*PI*(45+70*exp(-18*t))*t)*exp(-3.2*t)':s=48000:d=1.8" -f lavfi -i "anoisesrc=color=brown:duration=0.4:sample_rate=48000:amplitude=0.5" \
  -filter_complex "[1]lowpass=f=1800,afade=t=out:st=0:d=0.35:curve=exp[n];[0][n]amix=inputs=2:weights=1 0.6:normalize=0,alimiter=limit=0.9,aformat=channel_layouts=stereo" Brand/sfx/impact.wav
# riser: 1.6s rising filtered noise + tone, ends on the cut
f -f lavfi -i "anoisesrc=color=white:duration=1.6:sample_rate=48000:amplitude=0.35" -f lavfi -i "aevalsrc='0.25*sin(2*PI*(200*t+300*t*t))':s=48000:d=1.6" \
  -filter_complex "[0]highpass=f=400,lowpass=f=9000[n];[n][1]amix=inputs=2:normalize=0,afade=t=in:st=0:d=1.5:curve=exp,afade=t=out:st=1.55:d=0.05,aformat=channel_layouts=stereo" Brand/sfx/riser.wav
# hit: short low punch (beat accents)
f -f lavfi -i "aevalsrc='0.9*sin(2*PI*(60+120*exp(-40*t))*t)*exp(-9*t)':s=48000:d=0.6" -af "alimiter=limit=0.9,aformat=channel_layouts=stereo" Brand/sfx/hit.wav
# tick: tiny click (text type-ons)
f -f lavfi -i "aevalsrc='0.4*sin(2*PI*2200*t)*exp(-110*t)':s=48000:d=0.05" -af "aformat=channel_layouts=stereo" Brand/sfx/tick.wav
ls -1 Brand/sfx
