#!/bin/bash
# Instal·lador (i actualitzador) de l'app "Descarrega MP3" - sense Homebrew
echo ""
echo "=== Instal·lant Descarrega MP3 ==="
echo ""
BIN="$HOME/.local/bin"
T="$(mktemp -d)"
mkdir -p "$BIN" "$HOME/Applications"
if [ "$(uname -m)" = "arm64" ]; then DENO=aarch64; FF=arm64; else DENO=x86_64; FF=amd64; fi
dl() { curl -fL --progress-bar -o "$2" "$1"; }

echo "-> 1/4 yt-dlp (la descàrrega)"
if dl "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos" "$T/yt-dlp"; then
  mv -f "$T/yt-dlp" "$BIN/yt-dlp"; chmod +x "$BIN/yt-dlp"
else
  echo "No s'ha pogut baixar yt-dlp. Comprova la connexió i torna-ho a provar."
  read -n 1 -s -r -p "Prem una tecla per sortir"; exit 1
fi

echo "-> 2/4 deno (el necessita YouTube)"
dl "https://github.com/denoland/deno/releases/latest/download/deno-${DENO}-apple-darwin.zip" "$T/deno.zip" \
  && unzip -o -q "$T/deno.zip" -d "$BIN" && chmod +x "$BIN/deno" || echo "   (no s'ha pogut instal·lar deno; pot ser que alguns vídeos fallin)"

echo "-> 3/4 ffmpeg (per convertir a MP3)"
for p in ffmpeg ffprobe; do
  dl "https://ffmpeg.martin-riedl.de/redirect/latest/macos/${FF}/release/${p}.zip" "$T/$p.zip" \
    && unzip -o -q "$T/$p.zip" -d "$BIN" && chmod +x "$BIN/$p"
done
echo "-> 4/4 Rubber Band (canvi de to i velocitat d'alta qualitat)"
if dl "https://breakfastquay.com/files/releases/rubberband-4.0.0-gpl-executable-macos.tar.bz2" "$T/rb.tar.bz2" \
   && mkdir -p "$T/rb" && tar -xjf "$T/rb.tar.bz2" -C "$T/rb"; then
  RB="$(find "$T/rb" -type f -name rubberband | head -n 1)"
  [ -n "$RB" ] && cp -f "$RB" "$BIN/rubberband" && chmod +x "$BIN/rubberband"
fi
xattr -dr com.apple.quarantine "$BIN" 2>/dev/null
if [ -x "$BIN/rubberband" ] && ! "$BIN/rubberband" --version >/dev/null 2>&1; then rm -f "$BIN/rubberband"; fi
[ -x "$BIN/rubberband" ] || echo "   (no s'ha pogut instal·lar Rubber Band: el to es canviarà amb ffmpeg, una mica menys fi)"
if ! "$BIN/ffmpeg" -version >/dev/null 2>&1 || ! "$BIN/ffprobe" -version >/dev/null 2>&1; then
  rm -f "$BIN/ffmpeg" "$BIN/ffprobe"
  echo "   (no s'ha pogut instal·lar ffmpeg: els àudios es desaran en format M4A, que també es pot obrir a tot arreu)"
fi
rm -rf "$T"

# programa que fa la feina quan l'extensió de YouTube envia un tros (enllaç descarregamp3://)
cat > "$BIN/descarrega-tros" <<'TROS_EOF'
#!/bin/bash
# Descarrega MP3 - baixa un tros d'un vídeo de YouTube amb els canvis del panell (to, cents, velocitat, fades).
# El crida l'app «Descarrega MP3» quan l'extensió obre un enllaç descarregamp3://baixa?...
# Ha de funcionar amb el bash 3.2 que porta el Mac.

B="$HOME/.local/bin"
export PATH="$B:/opt/homebrew/bin:/usr/local/bin:$PATH"
DEST="${DMP3_SORTIDA:-$HOME/Downloads}"

avisa() { command -v osascript >/dev/null 2>&1 && osascript -e "display notification \"$1\" with title \"Descarrega MP3\"" >/dev/null 2>&1; echo "$1" >&2; }
falla() { echo "$1" >&2; exit 1; }

URL="$1"
case "$URL" in descarregamp3://*\?*) ;; *) falla "Enllaç no vàlid." ;; esac
Q="${URL#*\?}"

urldec() { local s="${1//+/ }"; printf '%b' "${s//%/\\x}"; }
U=""; INI=0; FI=""; ST=0; C=0; VEL=100; FIN=0; FOUT=0; FMT=mp3; NOM=""
IFS='&' read -ra PARTS <<< "$Q"
for p in "${PARTS[@]}"; do
  k="${p%%=*}"; v="$(urldec "${p#*=}")"
  case "$k" in
    u) U="$v" ;; ini) INI="$v" ;; fi) FI="$v" ;; st) ST="$v" ;; c) C="$v" ;;
    vel) VEL="$v" ;; fin) FIN="$v" ;; fout) FOUT="$v" ;; fmt) FMT="$v" ;; nom) NOM="$v" ;;
  esac
done

# només acceptem enllaços de YouTube i números (qualsevol web podria obrir un enllaç descarregamp3://)
case "$U" in https://www.youtube.com/watch\?v=*|https://youtube.com/watch\?v=*|https://youtu.be/*|https://music.youtube.com/watch\?v=*) ;; *) falla "Només es poden baixar vídeos de YouTube." ;; esac
case "$U" in *[\ \;\|\&\$\`\'\"\\]*) falla "Enllaç de YouTube no vàlid." ;; esac
esnum() { [[ "$1" =~ ^-?[0-9]+(\.[0-9]+)?$ ]]; }
for x in "$INI" "$ST" "$C" "$VEL" "$FIN" "$FOUT"; do esnum "$x" || falla "Valors no vàlids."; done
[ -z "$FI" ] || esnum "$FI" || falla "Valors no vàlids."
[ "$FMT" = wav ] || FMT=mp3
calc() { awk "BEGIN { printf \"%.6f\", ($1) }"; }

command -v ffmpeg >/dev/null 2>&1 || falla "Falta ffmpeg: torna a obrir l'instal·lador de Descarrega MP3."
TMPD="$(mktemp -d)"; trap 'rm -rf "$TMPD"' EXIT

avisa "Baixant l'àudio…"
if [ -n "$DMP3_FITXER" ]; then            # per fer proves sense YouTube
  F="$DMP3_FITXER"
else
  command -v yt-dlp >/dev/null 2>&1 || falla "Falta yt-dlp: torna a obrir l'instal·lador de Descarrega MP3."
  yt-dlp --no-playlist -q --no-warnings -f 'bestaudio/best' -o "$TMPD/a.%(ext)s" "$U" >&2 \
    || falla "No s'ha pogut baixar el vídeo. Si abans funcionava, torna a obrir l'instal·lador per actualitzar-lo."
  F="$(ls "$TMPD"/a.* 2>/dev/null | head -n 1)"
  [ -n "$F" ] || falla "No s'ha pogut baixar el vídeo."
  if [ -z "$NOM" ]; then NOM="$(yt-dlp --no-playlist -q --no-warnings --print title "$U" 2>/dev/null | head -n 1)"; fi
fi

if [ -z "$FI" ]; then
  FI="$(ffprobe -v error -show_entries format=duration -of default=nw=1:nk=1 "$F" 2>/dev/null)"
  esnum "$FI" || falla "No sé quant dura el vídeo."
fi
[ "$(calc "$FI > $INI")" = "1.000000" ] || falla "El final ha de ser després de l'inici."

T="$(calc "$VEL / 100")"
P="$(calc "exp(log(2) * ($ST + $C / 100) / 12)")"
D="$(calc "($FI - $INI) / $T")"

# 1) retall exacte  2) to i velocitat  3) fades
RETALL="atrim=start=$INI:end=$FI,asetpts=PTS-STARTPTS"
CANVI="$(calc "($T != 1) || ($P != 1)")"
FADES=""
[ "$(calc "$FIN > 0")" = "1.000000" ] && FADES="afade=t=in:st=0:d=$FIN:curve=qsin"
if [ "$(calc "$FOUT > 0")" = "1.000000" ]; then
  FO="afade=t=out:st=$(calc "$D - $FOUT < 0 ? 0 : $D - $FOUT"):d=$FOUT:curve=qsin"
  FADES="${FADES:+$FADES,}$FO"
fi
ENTRADA="$F"; FILTRE="$RETALL"
if [ "$CANVI" = "1.000000" ]; then
  if [ -z "$DMP3_SENSE_RB" ] && command -v rubberband >/dev/null 2>&1; then
    # Rubber Band (programa), motor R3 «fi»: el de més qualitat
    ffmpeg -hide_banner -loglevel error -nostdin -y -i "$F" -vn -af "$RETALL" -ac 2 -c:a pcm_f32le "$TMPD/tros.wav" \
      || falla "No s'ha pogut llegir l'àudio."
    avisa "Canviant el to i la velocitat…"
    rubberband -q -3 -T "$T" -f "$P" "$TMPD/tros.wav" "$TMPD/canviat.wav" >/dev/null 2>&1 \
      || rubberband -q -T "$T" -f "$P" "$TMPD/tros.wav" "$TMPD/canviat.wav" >/dev/null 2>&1 \
      || falla "No s'ha pogut canviar el to."
    ENTRADA="$TMPD/canviat.wav"; FILTRE=""
  elif [ -z "$DMP3_SENSE_RB" ] && ffmpeg -hide_banner -filters 2>/dev/null | grep -q ' rubberband '; then
    FILTRE="$FILTRE,rubberband=tempo=$T:pitch=$P:pitchq=quality:transients=crisp"
  else
    # sense Rubber Band: canvi de to amb asetrate i velocitat amb atempo
    A="$(calc "$T / $P")"
    FILTRE="$FILTRE,aresample=48000,asetrate=$(calc "48000 * $P"),aresample=48000"
    while [ "$(calc "$A < 0.5")" = "1.000000" ]; do FILTRE="$FILTRE,atempo=0.5"; A="$(calc "$A / 0.5")"; done
    while [ "$(calc "$A > 2")" = "1.000000" ]; do FILTRE="$FILTRE,atempo=2"; A="$(calc "$A / 2")"; done
    FILTRE="$FILTRE,atempo=$A"
  fi
fi
[ -n "$FADES" ] && FILTRE="${FILTRE:+$FILTRE,}$FADES"
[ -n "$FILTRE" ] || FILTRE="anull"

# nom del fitxer: el que envia l'extensió, net de caràcters problemàtics
NOM="$(printf '%s' "$NOM" | tr '/:\\' '   ' | tr -d '\000-\037' | cut -c1-150)"
[ -n "$NOM" ] || NOM="YouTube"
mkdir -p "$DEST"
OUT="$DEST/$NOM.$FMT"; n=2
while [ -e "$OUT" ]; do OUT="$DEST/$NOM ($n).$FMT"; n=$((n + 1)); done

avisa "Aplicant els canvis…"
if [ "$FMT" = wav ]; then CODEC="-c:a pcm_s16le"; else CODEC="-c:a libmp3lame -b:a 192k"; fi
ffmpeg -hide_banner -loglevel error -nostdin -y -i "$ENTRADA" -vn -af "$FILTRE" -ac 2 $CODEC "$OUT" \
  || { rm -f "$OUT"; falla "No s'ha pogut processar l'àudio."; }

echo "$OUT"
TROS_EOF
chmod +x "$BIN/descarrega-tros"

TMP="$(mktemp -t descarrega).applescript"
cat > "$TMP" <<'EOF'
on run
	set dest to text 1 thru -2 of (POSIX path of (path to downloads folder))
	set clip to ""
	try
		set clip to (the clipboard as text)
	end try
	if clip does not contain "youtu" then set clip to ""
	try
		set r to display dialog "Enganxa l'enllaç de YouTube:" default answer clip with title "Descarrega MP3" buttons {"Cancel·la", "Descarrega"} default button "Descarrega" cancel button "Cancel·la"
	on error
		return
	end try
	set u to text returned of r
	if u is "" then return
	display notification "Descarregant l'àudio..." with title "Descarrega MP3"
	set cmd to "set -f; B=\"$HOME/.local/bin\"; export PATH=\"$B:$PATH\"; mkdir -p " & quoted form of dest & "; if [ -x \"$B/ffmpeg\" ] && [ -x \"$B/ffprobe\" ]; then A='-x --audio-format mp3 --audio-quality 0'; else A='-f bestaudio[ext=m4a]/bestaudio'; fi; \"$B/yt-dlp\" --no-playlist $A -o " & quoted form of (dest & "/%(title)s.%(ext)s") & " " & quoted form of u & " 2>&1"
	try
		do shell script cmd
		display notification "Fet! És a Descàrregues" with title "Descarrega MP3" sound name "Glass"
		do shell script "open " & quoted form of dest
	on error errMsg
		if (length of errMsg) > 400 then set errMsg to text -400 thru -1 of errMsg
		display dialog "No s'ha pogut descarregar. Si abans funcionava, torna a obrir l'instal·lador de l'Escriptori per actualitzar-lo." & return & return & errMsg with title "Descarrega MP3" buttons {"D'acord"} default button "D'acord" with icon caution
	end try
end run

-- l'extensió de YouTube obre un enllaç descarregamp3://baixa?... amb el tros i els canvis
on open location u
	try
		set f to do shell script "\"$HOME/.local/bin/descarrega-tros\" " & quoted form of u
		display notification "Fet! És a Descàrregues" with title "Descarrega MP3" sound name "Glass"
		do shell script "open -R " & quoted form of f
	on error errMsg
		if (length of errMsg) > 400 then set errMsg to text -400 thru -1 of errMsg
		display dialog "No s'ha pogut descarregar el tros." & return & return & errMsg with title "Descarrega MP3" buttons {"D'acord"} default button "D'acord" with icon caution
	end try
end open location
EOF
rm -rf "$HOME/Applications/Descarrega MP3.app"
osacompile -o "$HOME/Applications/Descarrega MP3.app" "$TMP" && rm -f "$TMP"

# perquè l'extensió de YouTube pugui obrir l'app amb enllaços descarregamp3://
APP="$HOME/Applications/Descarrega MP3.app"
PL="$APP/Contents/Info.plist"
if [ -f "$PL" ]; then
  /usr/libexec/PlistBuddy -c "Delete :CFBundleURLTypes" "$PL" 2>/dev/null
  /usr/libexec/PlistBuddy -c "Add :CFBundleURLTypes array" \
    -c "Add :CFBundleURLTypes:0 dict" \
    -c "Add :CFBundleURLTypes:0:CFBundleURLName string cat.dudutorne.descarregamp3" \
    -c "Add :CFBundleURLTypes:0:CFBundleURLSchemes array" \
    -c "Add :CFBundleURLTypes:0:CFBundleURLSchemes:0 string descarregamp3" "$PL"
  codesign --force --deep -s - "$APP" 2>/dev/null
  /System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$APP" 2>/dev/null
fi

if [ -d "$HOME/Applications/Descarrega MP3.app" ]; then
  echo ""
  echo "=== Fet! ==="
  echo "L'app 'Descarrega MP3' és a la carpeta Aplicacions del teu usuari (també la trobes amb Spotlight)."
  echo "Els àudios es desen a Descàrregues."
  echo "Ara també la fa servir el botó Descarrega del panell de YouTube."
  open -R "$HOME/Applications/Descarrega MP3.app"
else
  echo "Alguna cosa ha fallat creant l'app."
fi
echo ""
read -n 1 -s -r -p "Prem una tecla per tancar"
