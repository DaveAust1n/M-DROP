import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownToLine, ArrowLeft, Check, CheckCircle2, ChevronRight, Copy,
  ImagePlus, Laptop, LoaderCircle, Link2, Radio, ScanLine, Send,
  Smartphone, Sparkles, Wifi, WifiOff, X
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { startTransfer, type ConnectionStatus, type ReceivedImage, type TransferSession } from "./lib/transfer";
import { supabaseConfigured } from "./lib/supabase";

type Screen = "home" | "receive" | "send";
type DownloadItem = ReceivedImage & { url: string };
const PUBLIC_APP_URL = "https://m-drop-eight.vercel.app/";

function createRoom() {
  const bytes = new Uint8Array(16);
  window.crypto.getRandomValues(bytes);
  return Array.from(bytes).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
function formatSize(bytes: number) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1048576) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / 1048576).toFixed(2) + " MB";
}
function pairingLink(room: string) {
  const url = new URL(PUBLIC_APP_URL);
  url.searchParams.set("room", room);
  return url.toString();
}

export default function App() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const initialRoom = params.get("room") || "";
  const [screen, setScreen] = useState<Screen>(initialRoom ? "send" : "home");
  const [room, setRoom] = useState(initialRoom);
  const [status, setStatus] = useState<ConnectionStatus>("disconnected");
  const [statusText, setStatusText] = useState("Ready when you are.");
  const [error, setError] = useState("");
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [received, setReceived] = useState<DownloadItem[]>([]);
  const [motionEnabled, setMotionEnabled] = useState(false);
  const [progress, setProgress] = useState({ sent: 0, total: 0 });
  const sensitivity = 30;
  const [copied, setCopied] = useState(false);
  const [sending, setSending] = useState(false);
  const sessionRef = useRef<TransferSession | null>(null);
  const receivedUrlRef = useRef<string[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const lastFlickRef = useRef(0);
  const sendingRef = useRef(false);

  const onStatus = useCallback((next: ConnectionStatus, message?: string) => {
    setStatus(next);
    if (message) setStatusText(message);
  }, []);

  const closeSession = useCallback(() => {
    sessionRef.current?.close();
    sessionRef.current = null;
  }, []);

  useEffect(() => () => {
    closeSession();
    receivedUrlRef.current.forEach((url) => URL.revokeObjectURL(url));
    receivedUrlRef.current = [];
  }, [closeSession]);

  const connect = useCallback(async (role: "receiver" | "sender", id: string) => {
    closeSession();
    setError("");
    setReceived([]);
    setProgress({ sent: 0, total: 0 });
    try {
      const next = await startTransfer(role, id, {
        onStatus,
        onProgress: (sent, total) => setProgress({ sent, total }),
        onReceived: (file: ReceivedImage) => {
          const url = URL.createObjectURL(file.blob);
          receivedUrlRef.current.push(url);
          setReceived((items) => [...items, { ...file, url }]);
          setStatusText("Image received. Ready to download.");
        }
      });
      sessionRef.current = next;
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Could not connect the devices.";
      setError(message);
      onStatus("error", message);
    }
  }, [closeSession, onStatus]);

  const startReceiving = useCallback(() => {
    const id = createRoom();
    setRoom(id);
    setScreen("receive");
    window.history.replaceState({}, "", window.location.pathname);
    void connect("receiver", id);
  }, [connect]);

  useEffect(() => {
    if (initialRoom) void connect("sender", initialRoom);
  }, [initialRoom, connect]);

  const sendFile = useCallback(async () => {
    if (!selectedFiles.length || sendingRef.current) return;
    setError("");
    sendingRef.current = true;
    setSending(true);
    try {
      if (!sessionRef.current) throw new Error("Still connecting. Wait for the laptop to pair.");
      for (let index = 0; index < selectedFiles.length; index += 1) {
        setStatusText(`Sending image ${index + 1} of ${selectedFiles.length}…`);
        setProgress({ sent: 0, total: selectedFiles[index].size });
        await sessionRef.current.sendFile(selectedFiles[index]);
      }
      setStatusText(`All ${selectedFiles.length} images sent successfully.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The images could not all be sent.");
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }, [selectedFiles]);

  const enableMotion = useCallback(async () => {
    setError("");
    const motionApi = DeviceMotionEvent as typeof DeviceMotionEvent & {
      requestPermission?: () => Promise<"granted" | "denied">
    };
    if (!("DeviceMotionEvent" in window)) {
      setError("Motion detection is not supported in this browser. Use the Send button.");
      return;
    }
    try {
      if (typeof motionApi.requestPermission === "function") {
        const permission = await motionApi.requestPermission();
        if (permission !== "granted") throw new Error("Motion permission was not granted. Use the Send button instead.");
      }
      setMotionEnabled(true);
      setStatusText("Motion detection is active. Give your phone a quick flick to send.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not enable motion access.");
    }
  }, []);

  useEffect(() => {
    if (!motionEnabled || screen !== "send") return;
    const handleMotion = (event: DeviceMotionEvent) => {
      if (!selectedFiles.length || sendingRef.current || !event.acceleration) return;
      const x = event.acceleration.x || 0;
      const y = event.acceleration.y || 0;
      const z = event.acceleration.z || 0;
      const magnitude = Math.sqrt(x * x + y * y + z * z);
      const now = Date.now();
      if (magnitude >= sensitivity && now - lastFlickRef.current > 1400) {
        lastFlickRef.current = now;
        void sendFile();
      }
    };
    window.addEventListener("devicemotion", handleMotion);
    return () => window.removeEventListener("devicemotion", handleMotion);
  }, [motionEnabled, screen, selectedFiles, sensitivity, sendFile]);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(pairingLink(room));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch { setError("Could not copy the link. Scan the QR code instead."); }
  };

  const goHome = () => {
    closeSession();
    setScreen("home");
    setRoom("");
    setStatus("disconnected");
    setStatusText("Ready when you are.");
    setSelectedFiles([]);
    setReceived([]);
    receivedUrlRef.current.forEach((url) => URL.revokeObjectURL(url));
    receivedUrlRef.current = [];
    setProgress({ sent: 0, total: 0 });
    setMotionEnabled(false);
    setError("");
    window.history.replaceState({}, "", window.location.pathname);
  };

  const connected = status === "connected";
  const percentage = progress.total ? Math.min(100, progress.sent / progress.total * 100) : 0;

  return (
    <main className="app-shell">
      <header className="topbar">
        <button className="brand" onClick={goHome} aria-label="M-DROP home">
          <span className="brand-mark"><span /></span><span>M-DROP</span>
        </button>
        <div className="topbar-right">
          <span className="private-note"><i className="privacy-dot" /> Direct transfer</span>
          <span className="version-pill">BETA</span>
        </div>
      </header>

      {screen === "home" && (
        <section className="home-view">
          <div className="hero-copy">
            <div className="eyebrow"><Sparkles size={14} /> SHARE WITHOUT THE FRICTION</div>
            <h1>Move it with<br /><span>a flick.</span></h1>
            <p className="hero-subtitle">Your phone and laptop, finally in sync. Send an image across devices without cables, apps or sign-ups.</p>
          </div>
          <div className="choice-grid">
            <button className="choice-card" onClick={startReceiving}>
              <span className="choice-icon"><Laptop size={25} /></span>
              <span className="choice-title">Receive on this device</span>
              <span className="choice-description">Open a pairing QR code on your laptop.</span>
              <span className="choice-action">Show pairing QR <ChevronRight size={17} /></span>
            </button>
            <button className="choice-card send-card" onClick={() => setError("To send from your phone, scan the QR code displayed on the receiving laptop.")}>
              <span className="choice-icon"><Smartphone size={25} /></span>
              <span className="choice-title">Send from this device</span>
              <span className="choice-description">Scan the QR code displayed on the laptop.</span>
              <span className="choice-action">Choose an image <ChevronRight size={17} /></span>
            </button>
          </div>
          {!supabaseConfigured && (
            <div className="setup-banner">
              <Radio size={18} />
              <div><strong>Pairing service not configured</strong><p>The interface is ready. Add the Supabase environment variables before testing device transfers.</p></div>
            </div>
          )}
          <div className="feature-strip">
            <span><Wifi size={15} /> Browser to browser</span>
            <span><Radio size={15} /> Flick to send</span>
            <span><Link2 size={15} /> No account needed</span>
          </div>
        </section>
      )}

      {screen === "receive" && (
        <section className={`workspace receiver-workspace ${connected ? "receiver-connected" : ""}`}>
          {!connected && !received && (
            <>
              <button className="back-link" onClick={goHome}><ArrowLeft size={16} /> Back</button>
              <div className="workspace-heading">
                <div className="eyebrow"><Laptop size={14} /> RECEIVING DEVICE</div>
                <h2>Your laptop is<br /><span>ready to receive.</span></h2>
                <p>Scan this code with your phone camera to pair it with this laptop.</p>
              </div>
              <div className="pair-layout">
                <div className="qr-card">
                  <div className="qr-frame"><QRCodeSVG value={pairingLink(room)} size={224} level="H" includeMargin /></div>
                  <div className="qr-caption"><ScanLine size={16} /> Scan with your phone camera</div>
                  <button className="copy-link-button" onClick={copyLink}>
                    {copied ? <Check size={16} /> : <Copy size={16} />}
                    {copied ? "Copied pairing link" : "Copy pairing link"}
                  </button>
                </div>
                <div className="pair-info">
                  <div className="status-card">
                    <StatusIcon status={status} />
                    <div><strong>{statusLabel(status)}</strong><p>{statusText}</p></div>
                    {status === "connecting" && <LoaderCircle className="spin" size={17} />}
                  </div>
                  <div className="how-card">
                    <span className="step-number">01</span><p>Open your camera on your phone.</p>
                    <span className="step-number">02</span><p>Scan the QR code and choose an image.</p>
                    <span className="step-number">03</span><p>Flick your phone or tap Send.</p>
                  </div>
                  <div className="secure-note"><i className="privacy-dot" /> Image bytes travel directly between devices.</div>
                </div>
              </div>
            </>
          )}
          {received.length > 0 && (
            <div className="received-gallery">
              <div className="success-label"><CheckCircle2 size={16} /> {received.length} IMAGE{received.length === 1 ? "" : "S"} RECEIVED</div>
              {received.map((file, index) => (
                <div className="received-card received-arrival" key={`${file.name}-${index}`}>
                  <div className="received-preview"><img src={file.url} alt={file.name} /></div>
                  <div className="received-details"><strong>{file.name}</strong><span>{formatSize(file.size)}</span></div>
                  <a className="download-button" href={file.url} download={file.name}><ArrowDownToLine size={17} /> Download</a>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {screen === "send" && (
        <section className="workspace send-workspace">
          <button className="back-link" onClick={goHome}><ArrowLeft size={16} /> Back</button>
          <div className="workspace-heading">
            <div className="eyebrow"><Smartphone size={14} /> SENDING DEVICE</div>
            <h2>Pick your image.<br /><span>Give it a flick.</span></h2>
            <p>Your image moves straight to the paired laptop. No upload queue, no sign-up.</p>
          </div>
          <div className="send-panel">
            <input ref={fileInputRef} className="visually-hidden" type="file" accept="image/*" multiple onChange={(event) => { const added = Array.from(event.currentTarget.files || []); setSelectedFiles((items) => [...items, ...added]); event.currentTarget.value = ""; }} />
            {selectedFiles.length > 0 ? (
              <div className="selected-files-list">
                <div className="selected-files-heading"><strong>{selectedFiles.length} image{selectedFiles.length === 1 ? "" : "s"} selected</strong><button className="text-button" onClick={() => fileInputRef.current?.click()}>Add more</button></div>
                {selectedFiles.map((file, index) => (
                  <div className="selected-file" key={`${file.name}-${index}`}>
                    <span className="selected-preview"><ImagePlus size={22} /></span>
                    <div className="selected-meta"><strong>{file.name}</strong><span>{formatSize(file.size)}</span></div>
                    <button className="icon-button" onClick={() => setSelectedFiles((items) => items.filter((_, itemIndex) => itemIndex !== index))} aria-label={`Remove ${file.name}`}><X size={17} /></button>
                  </div>
                ))}
              </div>
            ) : (
              <button className="file-picker" onClick={() => fileInputRef.current?.click()}>
                <span className="picker-icon"><ImagePlus size={24} /></span>
                <strong>Choose images</strong><span>Select multiple JPG, PNG, WEBP or other image files</span>
              </button>
            )}
            <div className={"connection-line " + (connected ? "online" : "")}>
              <i className="connection-indicator" /><span>{statusLabel(status)}</span><span className="connection-message">{statusText}</span>
            </div>
            <div className="motion-card">
              <div className="motion-copy"><span className="motion-icon"><Radio size={19} /></span><div><strong>Flick to send</strong><p>{motionEnabled ? "Motion detection is active." : "Enable motion access to send with a quick flick."}</p></div></div>
              <button className={"motion-toggle " + (motionEnabled ? "enabled" : "")} onClick={enableMotion} disabled={motionEnabled}>
                {motionEnabled ? <><Check size={15} /> Active</> : "Enable"}
              </button>
            </div>
            {progress.total > 0 && (
              <div className="progress-wrap">
                <div className="progress-label"><span>Transferring image batch</span><span>{Math.round(percentage)}%</span></div>
                <div className="progress-track"><span style={{ width: percentage + "%" }} /></div>
              </div>
            )}
            <button className="send-button" disabled={!selectedFiles.length || !connected || sending} onClick={() => void sendFile()}>
              {sending ? <LoaderCircle className="spin" size={18} /> : <Send size={17} />}
              {sending ? "Sending images…" : `Send ${selectedFiles.length || "images"}`}
            </button>
            <p className="manual-hint">A flick sends the whole selected batch. You can also send it with the button.</p>
          </div>
        </section>
      )}

      {error && <div className="toast-error" role="alert"><span>{error}</span><button onClick={() => setError("")} aria-label="Dismiss"><X size={16} /></button></div>}
      <footer className="footer"><span>© {new Date().getFullYear()} M-DROP</span><span>Made for moving things.</span></footer>
    </main>
  );
}

function StatusIcon({ status }: { status: ConnectionStatus }) {
  if (status === "connected") return <span className="status-symbol success"><CheckCircle2 size={19} /></span>;
  if (status === "error") return <span className="status-symbol error"><WifiOff size={19} /></span>;
  if (status === "connecting" || status === "waiting") return <span className="status-symbol pending"><LoaderCircle className="spin" size={19} /></span>;
  return <span className="status-symbol"><Wifi size={19} /></span>;
}
function statusLabel(status: ConnectionStatus) {
  if (status === "connecting") return "Connecting";
  if (status === "waiting") return "Waiting for device";
  if (status === "connected") return "Connected";
  if (status === "error") return "Connection issue";
  return "Not connected";
}