export function wavFromPcm(pcm, { sampleRate, channels }) {
  if (!Buffer.isBuffer(pcm) || !Number.isSafeInteger(sampleRate) || sampleRate <= 0 ||
      !Number.isSafeInteger(channels) || channels <= 0 || pcm.length % (channels * 2)) {
    throw new Error("Invalid PCM16 audio output");
  }
  const wav = Buffer.alloc(44 + pcm.length);
  const blockAlign = channels * 2;
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + pcm.length, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(channels, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * blockAlign, 28);
  wav.writeUInt16LE(blockAlign, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(pcm.length, 40);
  pcm.copy(wav, 44);
  return wav;
}
