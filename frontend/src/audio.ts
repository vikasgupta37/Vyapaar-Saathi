type Events = {
  state: (s: string) => void;
  notice: (s: string) => void;
  caption: (who: string, text: string) => void;
  refresh: () => void;
  metric: (kind: string, n: number) => void;
};
export class Voice {
  private stopRequested = false;
  private ws?: WebSocket;
  private ctx?: AudioContext;
  private stream?: MediaStream;
  private nodes = new Set<AudioBufferSourceNode>();
  private next = 0;
  private timer = 0;
  private generation = 0;
  private lastSpeech = 0;
  private awaitingAudio = false;
  private retries = 0;
  private upstreamReady = false;
  constructor(
    private token: string,
    private sid: string,
    private e: Events,
  ) {}
  async start() {
    try {
      if (!navigator.mediaDevices?.getUserMedia)
        throw Error("Microphone access needs HTTPS or localhost.");
      this.e.state("Connecting");
      this.ctx = new AudioContext({ sampleRate: 16000 });
      await this.ctx.resume();
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
        },
      });
      if (this.stopRequested) {
        this.stream.getTracks().forEach((t) => t.stop());
        return;
      }
      await this.ctx.audioWorklet.addModule("/mic.js");
      const capture = new AudioWorkletNode(this.ctx, "pcm-capture");
      this.ctx.createMediaStreamSource(this.stream).connect(capture);
      const mute = this.ctx.createGain();
      mute.gain.value = 0;
      capture.connect(mute).connect(this.ctx.destination);
      this.stream.getAudioTracks()[0].onended = () => {
        this.e.notice(
          "Microphone disconnected. Reconnect the device and start again.",
        );
        this.stop();
      };
      let speaking = false;
      capture.port.onmessage = ({ data }) => {
        if (
          !this.upstreamReady ||
          this.ws?.readyState !== WebSocket.OPEN ||
          this.ws.bufferedAmount > 64000
        )
          return;
        const pcm = new Int16Array(data);
        let power = 0;
        for (const s of pcm) power += s * s;
        const t = performance.now();
        if (Math.sqrt(power / pcm.length) > 650) {
          this.lastSpeech = t;
          speaking = true;
          this.awaitingAudio = true;
        } else if (speaking && t - this.lastSpeech > 330) {
          speaking = false;
          this.e.state("Thinking");
        }
        this.ws.send(data);
      };
      this.connect();
    } catch (err) {
      this.e.notice(
        err instanceof Error ? err.message : "Microphone unavailable.",
      );
      this.stop();
    }
  }
  sync() {
    if (this.ws?.readyState === WebSocket.OPEN)
      this.ws.send(JSON.stringify({ type: "sync" }));
  }
  private flush() {
    this.generation++;
    clearTimeout(this.timer);
    for (const n of this.nodes) {
      try {
        n.stop();
      } catch {}
    }
    this.nodes.clear();
    this.next = 0;
  }
  private connect() {
    const socket = new WebSocket(
      (location.protocol === "https:" ? "wss://" : "ws://") +
        location.host +
        "/api/live/" +
        this.sid,
    );
    this.ws = socket;
    socket.binaryType = "arraybuffer";
    socket.onopen = () => socket.send(this.token);
    socket.onmessage = ({ data }) => {
      if (this.stopRequested || socket !== this.ws) return;
      if (data instanceof ArrayBuffer) {
        const ctx = this.ctx!;
        const pcm = new Int16Array(data);
        const buf = ctx.createBuffer(1, pcm.length, 24000);
        const samples = buf.getChannelData(0);
        for (let i = 0; i < pcm.length; i++) samples[i] = pcm[i] / 32768;
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(ctx.destination);
        this.next = Math.max(ctx.currentTime, this.next);
        if (this.awaitingAudio && this.lastSpeech) {
          const rx = performance.now() - this.lastSpeech;
          this.e.metric("received", rx);
          this.e.metric(
            "audible",
            rx +
              1000 *
                (this.next -
                  ctx.currentTime +
                  (ctx.outputLatency || ctx.baseLatency || 0)),
          );
          this.awaitingAudio = false;
        }
        this.nodes.add(src);
        src.onended = () => this.nodes.delete(src);
        src.start(this.next);
        this.next += buf.duration;
        this.e.state("Speaking");
        return;
      }
      const m = JSON.parse(data);
      if (m.type === "ready") {
        this.upstreamReady = true;
        this.e.state("Listening");
        this.e.notice("Microphone connected. Speak naturally.");
      }
      if (m.type === "caption") this.e.caption(m.speaker, m.text);
      if (m.type === "interrupt") {
        this.flush();
        this.e.state("Listening");
      }
      if (m.type === "tool") {
        if (m.ms != null) this.e.metric("tool", m.ms);
        this.e.refresh();
      }
      if (m.type === "error") {
        this.e.notice(m.message);
        this.stop();
        return;
      }
      if (m.type === "hint") this.e.notice(m.message);
      if (m.type === "turn_end") {
        const gen = this.generation;
        this.timer = window.setTimeout(
          () => {
            if (gen !== this.generation) return;
            this.e.state("Listening");
            if (m.marker && socket.readyState === 1)
              socket.send(JSON.stringify({ type: "played", marker: m.marker }));
          },
          Math.max(
            0,
            (this.next - this.ctx!.currentTime + (this.ctx!.baseLatency || 0)) *
              1000,
          ),
        );
      }
    };
    socket.onclose = () => {
      this.upstreamReady = false;
      this.flush();
      if (!this.stopRequested && this.retries++ < 2) {
        this.e.state("Reconnecting");
        this.timer = window.setTimeout(
          () => this.connect(),
          800 * this.retries,
        );
      } else if (!this.stopRequested) {
        this.e.notice(
          "Voice disconnected. Your draft is saved. Check access or use text entry.",
        );
        this.stop();
      }
    };
  }
  stop() {
    this.stopRequested = true;
    this.flush();
    this.ws?.close();
    this.stream?.getTracks().forEach((t) => t.stop());
    if (this.ctx?.state !== "closed") void this.ctx?.close();
    this.e.state("Disconnected");
  }
}
