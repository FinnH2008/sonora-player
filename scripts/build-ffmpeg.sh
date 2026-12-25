#!/usr/bin/env bash
# Baut ffmpeg und ffprobe für Android, nur mit dem, was Sonora braucht (Ton und Coverbilder).
#
#   scripts/build-ffmpeg.sh arm64-v8a [x86_64]
#
# Das Ergebnis landet als libffmpeg.so/libffprobe.so in app/src/main/jniLibs: Android erlaubt nur dort
# ausführbare Dateien, und nur mit diesem Namensmuster.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
work="$root/build/ffmpeg"
api=24
sdk="${ANDROID_HOME:?ANDROID_HOME fehlt}"
ndk="$sdk/ndk/27.2.12479018"
bin="$ndk/toolchains/llvm/prebuilt/linux-x86_64/bin"
jobs="$(nproc)"

fetch() { # Name, Prüfsumme, Adresse
  local file="$work/$1.tar.gz"
  if [ ! -d "$work/$1" ]; then
    mkdir -p "$work/$1"
    curl -fsSL --retry 3 -o "$file" "$3"
    echo "$2  $file" | sha256sum -c --quiet
    tar xzf "$file" -C "$work/$1" --strip-components 1
  fi
}

fetch ffmpeg-8.0.1 "679aa13a19415d5ddab91e580084e3ab20c963c8240001e5cbb955a97bdd81b1" https://codeload.github.com/FFmpeg/FFmpeg/tar.gz/refs/tags/n8.0.1
fetch lame-3.100 "ddfe36cab873794038ae2c1210557ad34857a4b6bdc515785d1da9e175b1da1e" \
  https://downloads.sourceforge.net/project/lame/lame/3.100/lame-3.100.tar.gz
fetch opus-1.5.2 "9480e329e989f70d69886ded470c7f8cfe6c0667cc4196d4837ac9e668fb7404" https://codeload.github.com/xiph/opus/tar.gz/refs/tags/v1.5.2

for abi in "$@"; do
  extra=()
  case "$abi" in
    arm64-v8a) triple=aarch64-linux-android arch=aarch64 ;;
    # Nur für den Emulator, darum ohne handgeschriebenen Assembler (bräuchte nasm).
    x86_64) triple=x86_64-linux-android arch=x86_64 extra=(--disable-x86asm) ;;
    *) echo "Unbekannt: $abi" >&2; exit 1 ;;
  esac
  export CC="$bin/$triple$api-clang" CXX="$bin/$triple$api-clang++" AR="$bin/llvm-ar" RANLIB="$bin/llvm-ranlib" STRIP="$bin/llvm-strip"
  prefix="$work/$abi/prefix"
  mkdir -p "$work/$abi/lame" "$work/$abi/ffmpeg"

  if [ ! -f "$prefix/lib/libmp3lame.a" ]; then
    (cd "$work/$abi/lame" && "$work/lame-3.100/configure" --host="${triple/-linux-android/-linux-gnu}" --prefix="$prefix" \
      --disable-shared --enable-static --disable-frontend --disable-decoder CFLAGS="-O2 -fPIC" && make -j"$jobs" && make install)
  fi
  if [ ! -f "$prefix/lib/libopus.a" ]; then
    cmake -S "$work/opus-1.5.2" -B "$work/$abi/opus" -DCMAKE_TOOLCHAIN_FILE="$ndk/build/cmake/android.toolchain.cmake" \
      -DANDROID_ABI="$abi" -DANDROID_PLATFORM="android-$api" -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX="$prefix" \
      -DOPUS_BUILD_PROGRAMS=OFF -DOPUS_BUILD_TESTING=OFF
    cmake --build "$work/$abi/opus" -j"$jobs"
    cmake --install "$work/$abi/opus"
  fi

  pick() { # Bestandteile, die auf ein Muster passen, als Kommaliste
    "$work/ffmpeg-8.0.1/configure" "--list-$1" | tr -s ' \t' '\n' | grep -E "$2" | paste -sd,
  }
  (
    cd "$work/$abi/ffmpeg"
    PKG_CONFIG_LIBDIR="$prefix/lib/pkgconfig" "$work/ffmpeg-8.0.1/configure" \
      --prefix="$prefix" --target-os=android --arch="$arch" --enable-cross-compile \
      --cc="$CC" --cxx="$CXX" --ar="$AR" --ranlib="$RANLIB" --strip="$STRIP" --nm="$bin/llvm-nm" \
      --pkg-config="${PKG_CONFIG:-pkg-config}" --pkg-config-flags=--static \
      --extra-cflags="-I$prefix/include" --extra-ldflags="-L$prefix/lib" --extra-libs="-lm" \
      "${extra[@]}" --disable-everything --disable-autodetect --disable-doc --disable-ffplay --disable-network --disable-debug \
      --disable-avdevice --enable-zlib --enable-libmp3lame --enable-libopus \
      --enable-protocol=file,pipe \
      --enable-demuxer="$(pick demuxers '^(aac|ac3|aiff|amr|ape|asf|asf_o|au|caf|dsf|iff|dts|eac3|flac|matroska|mov|mp3|mpc|mpc8|ogg|pcm_.*|tak|tta|voc|w64|wav|wsd|wv|xwma|image2|image2pipe|image_.*|gif|mpegts|ffmetadata|concat)$')" \
      --enable-decoder="$(pick decoders '^(aac.*|ac3.*|adpcm_(ms|ima_wav|ima_qt|swf)|alac|amrnb|amrwb|ape|cook|dca|dsd_.*|dst|eac3|flac|gsm.*|mp1.*|mp2.*|mp3.*|mpc7|mpc8|opus|pcm_.*|ra_.*|shorten|speex|tak|truehd|tta|vorbis|wavpack|wma.*|xma.*|mjpeg|png|webp|vp8|gif|bmp)$' | tr ',' '\n' | grep -v '_at$\|mediacodec' | paste -sd,)" \
      --enable-parser=aac,aac_latm,ac3,dca,flac,mpegaudio,opus,vorbis,mjpeg,png,webp,tak \
      --enable-encoder=aac,flac,libmp3lame,libopus,pcm_s16le,pcm_s24le,pcm_f32le,mjpeg,png \
      --enable-muxer=adts,flac,ipod,mov,mp4,mp3,ogg,opus,wav,pcm_s16le,pcm_f32le,image2,image2pipe,null,ffmetadata \
      --enable-bsf=aac_adtstoasc \
      --enable-filter="$(pick filters '^(a(compressor|crusher|echo|fir|format|limiter|mix|null|pulsator|resample|setrate|split|tempo|trim|fade|pad|setpts|setnsamples|nullsrc|eval|delay|gate)|bass|treble|equalizer|lowshelf|highshelf|highpass|lowpass|bandpass|pan|vibrato|tremolo|chorus|flanger|volume|volumedetect|loudnorm|ebur128|dynaudnorm|stereotools|stereowiden|extrastereo|crossfeed|silencedetect|silenceremove|scale|crop|format|null|setsar|pad|fps|trim|setpts|channelmap|join|amerge|concat|anull.*|astats)$')"
    make -j"$jobs" ffmpeg ffprobe
  )
  out="$root/app/src/main/jniLibs/$abi"
  mkdir -p "$out"
  "$STRIP" -o "$out/libffmpeg.so" "$work/$abi/ffmpeg/ffmpeg"
  "$STRIP" -o "$out/libffprobe.so" "$work/$abi/ffmpeg/ffprobe"
  ls -l "$out"
done
