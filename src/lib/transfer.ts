import type { RealtimeChannel } from "@supabase/supabase-js";
import { supabase, supabaseConfigured } from "./supabase";

export type TransferRole = "receiver" | "sender";
export type ConnectionStatus = "connecting" | "waiting" | "connected" | "disconnected" | "error";
export type ReceivedImage = { blob: Blob; name: string; type: string; size: number };
type Handlers = {
  onStatus: (status: ConnectionStatus, message?: string) => void;
  onProgress?: (sent: number, total: number) => void;
  onReceived?: (file: ReceivedImage) => void;
};
type Signal =
  | { type: "ready" }
  | { type: "offer" | "answer"; description: RTCSessionDescriptionInit }
  | { type: "ice"; candidate: RTCIceCandidateInit };
export type TransferSession = { sendFile: (file: File) => Promise<void>; close: () => void };

const CHUNK_SIZE = 16 * 1024;
const BUFFER_LIMIT = 512 * 1024;

export async function startTransfer(role: TransferRole, room: string, handlers: Handlers): Promise<TransferSession> {
  if (!supabaseConfigured || !supabase) {
    throw new Error("Pairing is not configured yet. Add the Supabase environment variables and redeploy.");
  }

  const channel: RealtimeChannel = supabase.channel("mdrop:" + room, {
    config: { broadcast: { self: false } }
  });
  const peer = new RTCPeerConnection({
    iceServers: [{ urls: "stun:stun.l.google.com:19302" }]
  });

  let dataChannel: RTCDataChannel | null = null;
  let closed = false;
  let remoteReady = false;
  let offerStarted = false;
  let answerStarted = false;
  let readyTimer = 0;
  const pendingIce: RTCIceCandidateInit[] = [];
  let incoming: { name: string; type: string; size: number; chunks: ArrayBuffer[]; received: number } | null = null;

  const signal = async (message: Signal) => {
    if (closed) return;
    const result = await channel.send({
      type: "broadcast",
      event: "signal",
      payload: { from: role, message }
    });
    if (result === "error") handlers.onStatus("error", "Could not signal the other device. Check your network.");
  };

  const drainIce = async () => {
    while (pendingIce.length && remoteReady) {
      const item = pendingIce.shift();
      if (item) {
        try { await peer.addIceCandidate(item); }
        catch (error) { console.warn("ICE candidate ignored", error); }
      }
    }
  };

  const attachDataChannel = (dc: RTCDataChannel) => {
    dataChannel = dc;
    dc.binaryType = "arraybuffer";
    dc.bufferedAmountLowThreshold = 128 * 1024;
    dc.onopen = () => handlers.onStatus("connected", "Devices connected. Ready to transfer.");
    dc.onclose = () => { if (!closed) handlers.onStatus("disconnected", "The transfer channel was closed."); };
    dc.onerror = () => handlers.onStatus("error", "The data channel encountered an error.");
    dc.onmessage = (event: MessageEvent) => {
      if (typeof event.data === "string") {
        let message: { type?: string; name?: string; mime?: string; size?: number };
        try { message = JSON.parse(event.data); } catch { return; }
        if (message.type === "file-start") {
          incoming = {
            name: message.name || "received-image",
            type: message.mime || "application/octet-stream",
            size: Number(message.size) || 0,
            chunks: [],
            received: 0
          };
          handlers.onProgress?.(0, incoming.size);
        } else if (message.type === "file-end" && incoming) {
          const completed = incoming;
          const blob = new Blob(completed.chunks, { type: completed.type });
          handlers.onReceived?.({
            blob,
            name: completed.name,
            type: completed.type,
            size: blob.size
          });
          handlers.onProgress?.(blob.size, completed.size);
          incoming = null;
        }
        return;
      }
      if (incoming && event.data instanceof ArrayBuffer) {
        incoming.chunks.push(event.data);
        incoming.received += event.data.byteLength;
        handlers.onProgress?.(incoming.received, incoming.size);
      }
    };
  };

  channel.on("broadcast", { event: "signal" }, async ({ payload }) => {
    if (!payload || payload.from === role || !payload.message) return;
    const message = payload.message as Signal;
    try {
      if (message.type === "ready" && role === "receiver" && !offerStarted) {
        offerStarted = true;
        handlers.onStatus("waiting", "Phone detected. Pairing devices…");
        const offer = await peer.createOffer();
        await peer.setLocalDescription(offer);
        await signal({ type: "offer", description: offer });
      } else if (message.type === "offer" && role === "sender" && !answerStarted) {
        answerStarted = true;
        window.clearInterval(readyTimer);
        await peer.setRemoteDescription(message.description);
        remoteReady = true;
        await drainIce();
        const answer = await peer.createAnswer();
        await peer.setLocalDescription(answer);
        await signal({ type: "answer", description: answer });
        handlers.onStatus("waiting", "Negotiating a direct connection…");
      } else if (message.type === "answer" && role === "receiver") {
        await peer.setRemoteDescription(message.description);
        remoteReady = true;
        await drainIce();
      } else if (message.type === "ice") {
        if (remoteReady) await peer.addIceCandidate(message.candidate);
        else pendingIce.push(message.candidate);
      }
    } catch (error) {
      console.error("WebRTC signalling error", error);
      handlers.onStatus("error", "Device pairing failed. Please reconnect.");
    }
  });

  peer.onicecandidate = (event) => {
    if (event.candidate) void signal({ type: "ice", candidate: event.candidate.toJSON() });
  };
  peer.onconnectionstatechange = () => {
    if (peer.connectionState === "connected") handlers.onStatus("connected", "Devices connected. Ready to transfer.");
    if (peer.connectionState === "failed") handlers.onStatus("error", "A direct connection failed on this network. A relay may be needed.");
    if (peer.connectionState === "disconnected") handlers.onStatus("disconnected", "Connection interrupted. Keep both devices online.");
  };

  if (role === "receiver") attachDataChannel(peer.createDataChannel("mdrop-image", { ordered: true }));
  else peer.ondatachannel = (event) => attachDataChannel(event.channel);

  handlers.onStatus("connecting", "Connecting to the pairing service…");
  await new Promise<void>((resolve, reject) => {
    const timeout = window.setTimeout(() => reject(new Error("Pairing service timed out. Try again.")), 15000);
    channel.subscribe((status, error) => {
      if (status === "SUBSCRIBED") {
        window.clearTimeout(timeout);
        resolve();
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        window.clearTimeout(timeout);
        reject(error ?? new Error("Could not connect to the pairing service."));
      }
    });
  });

  if (role === "receiver") {
    handlers.onStatus("waiting", "Waiting for your phone to connect…");
  } else {
    handlers.onStatus("waiting", "Laptop found. Starting secure pairing…");
    void signal({ type: "ready" });
    readyTimer = window.setInterval(() => void signal({ type: "ready" }), 1000);
  }

  const waitForBuffer = async (dc: RTCDataChannel) => {
    if (dc.bufferedAmount <= BUFFER_LIMIT) return;
    await new Promise<void>((resolve) => {
      const fallback = window.setTimeout(resolve, 10000);
      dc.onbufferedamountlow = () => {
        window.clearTimeout(fallback);
        resolve();
      };
    });
  };

  return {
    async sendFile(file: File) {
      const dc = dataChannel;
      if (!dc || dc.readyState !== "open") throw new Error("The laptop is not connected yet.");
      if (!file.type.startsWith("image/")) throw new Error("Choose an image file.");
      dc.send(JSON.stringify({ type: "file-start", name: file.name, mime: file.type, size: file.size }));
      let sent = 0;
      while (sent < file.size) {
        await waitForBuffer(dc);
        const part = file.slice(sent, sent + CHUNK_SIZE);
        dc.send(await part.arrayBuffer());
        sent += part.size;
        handlers.onProgress?.(sent, file.size);
      }
      dc.send(JSON.stringify({ type: "file-end" }));
      handlers.onStatus("connected", "Image sent successfully.");
    },
    close() {
      closed = true;
      window.clearInterval(readyTimer);
      try {
        dataChannel?.close();
        peer.close();
        void supabase?.removeChannel(channel);
      } catch (error) { console.warn("Transfer cleanup issue", error); }
    }
  };
}