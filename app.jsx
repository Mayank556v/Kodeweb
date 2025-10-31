import React, { useEffect, useRef, useState } from "react";

/*
  Kode Web — Offline-first single-file React app (App.jsx)
  - Place your scanned symbol sheet at: public/assets/sheet.png
  - Upload sheet via UI or the sheet at public/assets/sheet.png will be used as default.
  - Extracted symbols saved to localStorage under "kode_symbols_v1".
  - Rooms and messages stored locally (localStorage) under "kode_rooms_v1".
*/

function idxToChar(i) { return String.fromCharCode(65 + i); }

export default function KodeWebApp() {
  const [phase, setPhase] = useState("intro"); // intro -> setup -> extract -> chat
  const [sheetURL, setSheetURL] = useState("/assets/sheet.png");
  const [symbols, setSymbols] = useState([]); // data URLs of 26 images
  const [extracted, setExtracted] = useState(false);
  const [rows, setRows] = useState([]);
  const canvasRef = useRef(null);
  const fileRef = useRef(null);

  // Chat states
  const [room, setRoom] = useState("");
  const [pw, setPw] = useState("");
  const [name, setName] = useState("");
  const [inRoom, setInRoom] = useState(false);
  const [messages, setMessages] = useState([]); // messages for current room
  const [draft, setDraft] = useState([]); // array of symbol indexes

  // load stored symbols/rooms/messages on start
  useEffect(() => {
    const s = localStorage.getItem("kode_symbols_v1");
    if (s) setSymbols(JSON.parse(s));
    const lastRoom = localStorage.getItem("kode_last_room");
    if (lastRoom) setRoom(lastRoom);
    // show intro for 2.2s then go to setup
    const t = setTimeout(()=> setPhase("setup"), 2200);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    localStorage.setItem("kode_symbols_v1", JSON.stringify(symbols));
  }, [symbols]);

  // Utility to load image
  function loadImage(url) {
    return new Promise((res, rej) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => res(img);
      img.onerror = rej;
      img.src = url;
    });
  }

  // When user uploads a file
  function onFile(e) {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    const url = URL.createObjectURL(f);
    setSheetURL(url);
    setPhase("extract");
    setExtracted(false);
  }

  // Auto-extract algorithm: finds right-side column and splits into 26 horizontal crops
  async function autoExtract() {
    if (!sheetURL) return alert("No sheet loaded.");
    const img = await loadImage(sheetURL);
    const c = canvasRef.current;
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext("2d");
    ctx.drawImage(img, 0, 0);
    const data = ctx.getImageData(0,0,c.width,c.height).data;
    // restrict to right area where symbols appear (works for your scanned sheet)
    const left = Math.floor(c.width * 0.38);
    const right = Math.floor(c.width * 0.92);
    const rowCounts = new Array(c.height).fill(0);
    for (let y=0;y<c.height;y++){
      let cnt=0;
      for (let x=left;x<right;x++){
        const i = (y*c.width + x)*4;
        const r=data[i], g=data[i+1], b=data[i+2];
        if ((r+g+b)/3 < 240) cnt++;
      }
      rowCounts[y] = cnt;
    }
    const thresh = 6;
    let groups = [];
    let inRun=false, st=0;
    for (let y=0;y<c.height;y++){
      if(!inRun && rowCounts[y] > thresh){ inRun=true; st = y; }
      if(inRun && rowCounts[y] <= thresh){ inRun=false; groups.push([st, y]); }
    }
    // if not enough groups, slice evenly inside bounding area
    if (groups.length < 26) {
      let minY=c.height, maxY=0;
      for (let y=0;y<c.height;y++) if (rowCounts[y] > thresh) { minY=Math.min(minY,y); maxY=Math.max(maxY,y); }
      if (maxY <= minY) { minY = 0; maxY = c.height; }
      const total = maxY - minY + 1;
      groups = [];
      for (let i=0;i<26;i++){
        const s = Math.round(minY + (i*total)/26);
        const e = Math.round(minY + ((i+1)*total)/26);
        groups.push([s,e]);
      }
    }
    // if too many groups, merge smallest gaps
    while (groups.length > 26) {
      let bestIdx=0, bestGap=Infinity;
      for (let i=0;i<groups.length-1;i++){
        const gap = groups[i+1][0] - groups[i][1];
        if (gap < bestGap) { bestGap = gap; bestIdx = i; }
      }
      groups[bestIdx] = [groups[bestIdx][0], groups[bestIdx+1][1]];
      groups.splice(bestIdx+1,1);
    }

    // build crops
    const detected = groups.map(g => ({ x:left, y:g[0], w:right-left, h: Math.max(12, g[1]-g[0]) }));
    setRows(detected);
    // crop images
    const imgs = detected.slice(0,26).map(r => {
      const tmp = document.createElement("canvas");
      tmp.width = r.w; tmp.height = r.h;
      tmp.getContext("2d").drawImage(img, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
      const trimmed = trimCanvas(tmp, 245);
      return trimmed.toDataURL("image/png");
    });
    setSymbols(imgs);
    setExtracted(true);
    setPhase("chat");
  }

  // Trim whitespace (whiteThreshold keeps handwriting look)
  function trimCanvas(canvas, whiteThreshold=240){
    const ctx = canvas.getContext("2d");
    const w = canvas.width, h = canvas.height;
    const img = ctx.getImageData(0,0,w,h);
    let minX=w, minY=h, maxX=0, maxY=0;
    for (let y=0;y<h;y++){
      for (let x=0;x<w;x++){
        const i = (y*w+x)*4;
        const r = img.data[i], g = img.data[i+1], b = img.data[i+2];
        if ((r+g+b)/3 < whiteThreshold) {
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX <= minX || maxY <= minY) return canvas;
    const nw = maxX - minX + 1, nh = maxY - minY + 1;
    const out = document.createElement("canvas"); out.width = nw; out.height = nh;
    out.getContext("2d").putImageData(ctx.getImageData(minX, minY, nw, nh), 0, 0);
    return out;
  }

  // Keyboard actions
  function pressKey(idx) {
    setDraft(d => [...d, idx]);
  }
  function clearDraft() { setDraft([]); }
  function sendDraftToRoom() {
    if (!inRoom) return alert("Enter a room first.");
    if (!draft.length) return;
    const roomKey = `kode_room_${room}`;
    const raw = localStorage.getItem(roomKey);
    const msgs = raw ? JSON.parse(raw) : [];
    msgs.push({ name: name || "Anon", ts: Date.now(), symbols: draft });
    localStorage.setItem(roomKey, JSON.stringify(msgs));
    setMessages(msgs);
    setDraft([]);
  }

  // Create a room locally (store password hash simply)
  function createRoom() {
    if (!room || !pw) return alert("Provide room name and password.");
    const roomsRaw = localStorage.getItem("kode_rooms_v1") || "{}";
    const rooms = JSON.parse(roomsRaw);
    rooms[room] = { pw }; // simple store; for production use hashed & server-side verification
    localStorage.setItem("kode_rooms_v1", JSON.stringify(rooms));
    alert("Room created (stored locally). Now Enter Room to join.");
  }

  function enterRoom() {
    if (!room || !pw) return alert("Provide room name and password.");
    const roomsRaw = localStorage.getItem("kode_rooms_v1") || "{}";
    const rooms = JSON.parse(roomsRaw);
    if (!rooms[room] || rooms[room].pw !== pw) return alert("Wrong password or room doesn't exist.");
    localStorage.setItem("kode_last_room", room);
    setInRoom(true);
    const roomKey = `kode_room_${room}`;
    const raw = localStorage.getItem(roomKey) || "[]";
    setMessages(JSON.parse(raw));
    setPhase("chat");
  }

  // Remove room (local)
  function leaveRoom() {
    setInRoom(false);
    setMessages([]);
  }

  // Show extracted preview helper
  useEffect(()=> {
    // save messages when messages update (persist current room)
    if (inRoom && room) {
      localStorage.setItem(`kode_room_${room}`, JSON.stringify(messages));
    }
  }, [messages]);

  // Render helpers for UI elements that use images
  function SymbolKey({ src, idx }) {
    return (
      <button className="symbol-key" onClick={() => pressKey(idx)} title={idxToChar(idx)}>
        <img src={src} alt={`s-${idx}`} />
      </button>
    );
  }

  // If no symbols exist, allow user to load default sheet embedded in public assets
  async function loadDefaultSheet() {
    setSheetURL("/assets/sheet.png");
    setPhase("extract");
  }

  // UI:
  // Phase: intro (code rain) -> setup -> extract -> chat
  return (
    <div className="app-root">
      <header className="top">
        <div className="title">Kode Web</div>
        <div className="subtitle">Chat in the language of codes</div>
      </header>

      {phase === "intro" && (
        <div className="intro">
          <div className="rain-canvas" />
          <div className="intro-center">
            <h1>Welcome to Kode Web</h1>
            <p>Chat in the language of codes</p>
            <button className="btn" onClick={() => setPhase("setup")}>Enter</button>
          </div>
        </div>
      )}

      {phase === "setup" && (
        <main className="panel">
          <h3>Setup</h3>
          <p>Upload your scanned sheet with 26 symbols (A–Z) or use the embedded sheet.</p>
          <input type="file" accept="image/*" onChange={(e)=>onFile(e)} ref={fileRef} />
          <div style={{marginTop:10}}>
            <button className="btn" onClick={()=>fileRef.current && fileRef.current.click()}>Upload sheet</button>
            <button className="btn" onClick={loadDefaultSheet}>Use embedded sheet</button>
            <button className="btn" onClick={()=>{
              if (symbols.length===26) { setPhase("chat"); setExtracted(true); }
              else alert("No extracted symbols yet. Upload sheet and extract.");
            }}>Start Chat (if symbols present)</button>
          </div>

          <div style={{marginTop:16}}>
            <h4>Preview (extracted symbols)</h4>
            <div className="symbols-grid">
              {symbols.length>0 ? symbols.map((s,i)=>(
                <div className="symbol-preview" key={i}>
                  <img src={s} alt={`p-${i}`} />
                  <div className="label">{idxToChar(i)}</div>
                </div>
              )) : <div className="muted">No preview yet.</div>}
            </div>
            <p className="muted">If auto-extraction doesn't detect all 26 symbols, re-upload a clearer photo and try again.</p>
          </div>
        </main>
      )}

      {phase === "extract" && (
        <main className="panel">
          <h3>Auto-extract symbols</h3>
          <p>Verify the sheet below, then press <b>Auto-extract 26 symbols</b>.</p>
          <div className="sheet-area">
            <canvas ref={canvasRef} style={{maxWidth:"100%", border:"2px solid rgba(0,255,106,0.05)"}} />
          </div>
          <div style={{marginTop:12}}>
            <button className="btn" onClick={autoExtract}>Auto-extract 26 symbols</button>
            <button className="btn muted" onClick={()=>setPhase("setup")}>Cancel</button>
          </div>
        </main>
      )}

      {(phase === "chat" || extracted) && (
        <main className="chat-layout">
          <aside className="left-panel">
            <h3>Room</h3>
            <input placeholder="Room name" value={room} onChange={(e)=>setRoom(e.target.value)} />
            <input placeholder="Room password" value={pw} onChange={(e)=>setPw(e.target.value)} />
            <div className="row">
              <button className="btn" onClick={createRoom}>Create Room</button>
              <button className="btn" onClick={enterRoom}>Enter Room</button>
            </div>

            <h3 style={{marginTop:12}}>Identity</h3>
            <input placeholder="Display name" value={name} onChange={(e)=>setName(e.target.value)} />

            <h3 style={{marginTop:12}}>Symbols</h3>
            <div className="symbols-grid small">
              {symbols.map((s,i)=>(
                <div className="symbol-preview small" key={i}>
                  <img src={s} alt={`s-${i}`} />
                </div>
              ))}
            </div>

            <div style={{marginTop:12}}>
              <button className="btn muted" onClick={()=>{localStorage.removeItem("kode_symbols_v1"); setSymbols([]); setExtracted(false); setPhase("setup");}}>Reset Symbols</button>
            </div>
          </aside>

          <section className="main-chat">
            <div className="messages" id="messages">
              {messages.length === 0 && <div className="muted">No messages yet in this room.</div>}
              {messages.map((m,mi)=>(
                <div className="message" key={mi}>
                  <div className="meta">{m.name} — {new Date(m.ts).toLocaleTimeString()}</div>
                  <div className="bubble">
                    {m.symbols.map((si,ii)=>(<img key={ii} src={symbols[si]} className="msg-sym" alt="" />))}
                  </div>
                </div>
              ))}
            </div>

            <div className="composer">
              <div className="keyboard">
                {symbols.map((s,i)=>(
                  <SymbolKey src={s} idx={i} key={i} />
                ))}
                <button className="symbol-key action" onClick={clearDraft}>Clear</button>
                <button className="symbol-key action" onClick={sendDraftToRoom}>Send</button>
              </div>

              <div className="draft">
                {draft.map((si,i)=>(<img key={i} src={symbols[si]} className="draft-sym" alt="" />))}
              </div>

              <div style={{marginTop:8}}>
                <button className="btn muted" onClick={leaveRoom}>Leave Room</button>
              </div>
            </div>
          </section>
        </main>
      )}

      {/* hidden canvas used for extraction */}
      <canvas id="hiddenCanvas" style={{display:"none"}} />

      {/* inject CSS */}
      <style>{style}</style>
    </div>
  );
}

// Styles (Matrix green-on-black)
const style = `
:root{--bg:#000700;--panel:#001100;--neon:#00ff6a;--muted:#0b3b15}
*{box-sizing:border-box;font-family:Inter, system-ui, -apple-system, 'Segoe UI', Roboto, Arial}
body{margin:0;background:#000}
.app-root{min-height:100vh;background:linear-gradient(180deg,#000,#001100);color:var(--neon)}
.top{display:flex;flex-direction:column;padding:14px 18px;border-bottom:1px solid rgba(0,255,106,0.06)}
.top .title{font-weight:800;font-size:18px}
.top .subtitle{font-size:12px;color:var(--muted)}
.panel{padding:16px}
.btn{background:transparent;border:1px solid rgba(0,255,106,0.12);padding:8px 10px;border-radius:8px;color:var(--neon);margin-right:8px}
.btn.muted{opacity:0.7}
.sheet-area{margin-top:12px}
.symbols-grid{display:flex;flex-wrap:wrap;gap:12px}
.symbol-preview{width:80px;height:80px;background:#001100;border:1px solid rgba(0,255,106,0.06);display:flex;align-items:center;justify-content:center;padding:6px;border-radius:6px}
.symbol-preview img{max-width:100%;max-height:100%}
.symbol-preview .label{font-size:12px;color:var(--muted);margin-top:4px}
.chat-layout{display:flex;gap:12px;padding:12px}
.left-panel{width:260px;background:var(--panel);padding:12px;border-radius:8px}
.main-chat{flex:1;display:flex;flex-direction:column}
.messages{flex:1;overflow:auto;padding:12px;background:rgba(0,0,0,0.25);border-radius:8px}
.message{margin-bottom:12px}
.meta{font-size:12px;color:var(--muted);margin-bottom:6px}
.bubble{background:rgba(0,255,106,0.03);padding:10px;border-radius:10px;display:inline-flex;gap:6px;align-items:center;flex-wrap:wrap}
.msg-sym{height:28px}
.composer{margin-top:12px}
.keyboard{display:flex;flex-wrap:wrap;gap:8px;background:var(--panel);padding:12px;border-radius:8px}
.symbol-key{background:#011a00;border:1px solid rgba(0,255,106,0.06);padding:8px;border-radius:6px;width:56px;height:56px;display:flex;align-items:center;justify-content:center}
.symbol-key img{max-width:100%;max-height:100%}
.symbol-key.action{flex:1}
.draft{margin-top:8px;background:rgba(0,0,0,0.25);padding:8px;border-radius:6px;display:flex;gap:6px;flex-wrap:wrap}
.draft-sym{height:32px}
.small .symbol-preview{width:48px;height:48px}
.muted{color:var(--muted)}

/* Intro code rain simple animation (short intro only) */
.intro{position:relative;height:60vh;display:flex;align-items:center;justify-content:center}
.intro-center{position:relative;z-index:3;text-align:center}
.rain-canvas{position:absolute;inset:0;z-index:1;background:linear-gradient(180deg,#000,#001100);opacity:1}
.intro h1{font-size:28px;margin:0}
`;

// END of App.jsx