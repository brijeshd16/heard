// A thin wrapper over MediaRecorder. Safari records mp4, Chrome and Firefox webm or ogg.

const TYPES = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus", "audio/webm"];

export class Recorder {
  private rec: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private stream: MediaStream | null = null;
  private started = 0;

  get recording(): boolean {
    return this.rec?.state === "recording";
  }

  get elapsed(): number {
    return this.started ? (Date.now() - this.started) / 1000 : 0;
  }

  async start(): Promise<number> {
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
    });
    const mimeType = TYPES.find((t) => MediaRecorder.isTypeSupported(t));
    this.rec = new MediaRecorder(this.stream, mimeType ? { mimeType } : undefined);
    this.chunks = [];
    this.rec.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
    this.rec.start(1000);
    this.started = Date.now();
    return this.started;
  }

  stop(): Promise<{ blob: Blob; duration: number }> {
    const rec = this.rec;
    if (!rec) return Promise.reject(new Error("Not recording"));
    const duration = this.elapsed;
    return new Promise((resolve) => {
      rec.onstop = () => {
        this.stream?.getTracks().forEach((t) => t.stop());
        this.started = 0;
        resolve({ blob: new Blob(this.chunks, { type: rec.mimeType || "audio/webm" }), duration });
      };
      rec.stop();
    });
  }
}
