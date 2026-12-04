import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowRight, AudioLines, Check, Eye, EyeOff, Headphones, Languages, ShieldCheck, Warehouse } from "lucide-react";
import "./login.css";

export type Session = { token: string; role: "clerk" | "manager" };
export type Config = { local: boolean; firebaseKey: string; voice: boolean; setupRequired?: boolean };
const storageKey = "saathi.access";

function VoiceArt() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const draw = () => {
      const { width: w, height: h } = canvas.getBoundingClientRect();
      const scale = Math.min(devicePixelRatio, 2);
      canvas.width = w * scale;
      canvas.height = h * scale;
      const ctx = canvas.getContext("2d");
      if (!ctx || !w || !h) return;
      ctx.scale(scale, scale);
      for (let ribbon = 0; ribbon < 2; ribbon++) {
        for (let i = 0; i < 62; i++) {
          const t = i / 61;
          ctx.beginPath();
          ctx.strokeStyle = ribbon ? "rgba(142,222,208,.44)" : "rgba(98,171,208,.42)";
          ctx.lineWidth = .9;
          for (let x = -2; x <= w + 2; x += 2) {
            const u = x / w;
            const y = ribbon
              ? .45 + .14 * Math.sin(u * 6.1 + t * 1.8) + .115 * Math.sin(u * 10.4 + t * 2.6) + t * .22
              : .44 + .19 * Math.sin(u * 7.7 - .85 + t * 1.25) + .07 * Math.sin(u * 12.5 + t * 2) + t * .21;
            if (x === -2) ctx.moveTo(x, y*h);
            else ctx.lineTo(x, y*h);
          }
          ctx.stroke();
        }
      }
    };
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);
  return <canvas className="login-art" ref={ref} aria-hidden="true" />;
}

async function verify(token: string): Promise<Session> {
  const id = sessionStorage.draftId || (sessionStorage.draftId = crypto.randomUUID());
  const res = await fetch("/api/workspace/" + id, { headers: { Authorization: "Bearer " + token } });
  if (!res.ok) throw Error(res.status === 401 || res.status === 403 ? "Your session has expired or this account has no workspace access." : "Could not reach your workspace. Please try again.");
  const { user } = await res.json();
  if (user !== "clerk" && user !== "manager") throw Error("This account has no workspace role.");
  return {token,role:user};
}

export function Login({children}:{children:(config:Config, session:Session, signOut:()=>void)=>ReactNode}) {
  const [config,setConfig] = useState<Config|null>(null);
  const [session,setSession] = useState<Session|null>(null);
  const [loading,setLoading] = useState(true);
  const [attempt,setAttempt] = useState(0);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [hi,setHi] = useState(localStorage.language==="hi");
  const [role,setRole] = useState<Session["role"]>(location.hash==="#approvals"?"manager":"clerk");
  const [email,setEmail] = useState(""), [password,setPassword] = useState(""), [visible,setVisible] = useState(false);
  const copy = (en:string,hindi:string)=>hi?hindi:en;

  useEffect(()=>{
    let active=true;
    (async()=>{
      setLoading(true);setError("");
      const res=await fetch("/api/config");
      if(!res.ok)throw Error("Could not load sign-in settings.");
      const c:Config=await res.json();
      if(!active)return;
      setConfig(c);
      const token=sessionStorage.getItem(storageKey) || (!c.local && sessionStorage.firebaseToken);
      if(token){
        const current=await verify(token);
        if(active){sessionStorage.setItem(storageKey,token);setSession(current);}
      }
    })().catch(e=>{if(active){sessionStorage.removeItem(storageKey);delete sessionStorage.firebaseToken;setError(e.message);}})
      .finally(()=>{if(active)setLoading(false)});
    return ()=>{active=false};
  },[attempt]);

  function signOut() {
    sessionStorage.removeItem(storageKey);
    delete sessionStorage.firebaseToken;
    delete sessionStorage.draftId;
    setSession(null);setPassword("");setError("");setVisible(false);
    setHi(localStorage.language==="hi");
    history.replaceState(null,"",location.pathname+location.search);
  }
  useEffect(()=>{
    const expired=(e:Event)=>{
      if(session && (e as CustomEvent).detail===session.token){signOut();setError("Your session has expired. Sign in again.");}
    };
    window.addEventListener("saathi-session-expired",expired);
    return ()=>window.removeEventListener("saathi-session-expired",expired);
  },[session]);

  async function submit(e:FormEvent){
    e.preventDefault();
    if(!config || config.setupRequired || busy || loading)return;
    setBusy(true);setError("");
    try{
      let token:string;
      if(config.local){
        const res=await fetch("/api/local/"+role,{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});
        if(!res.ok)throw Error("Demo sign-in is unavailable. Open this workspace on localhost.");
        token=(await res.json()).token;
      }else{
        const res=await fetch("https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key="+encodeURIComponent(config.firebaseKey),{
          method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email:email.trim(),password,returnSecureToken:true})
        });
        if(!res.ok)throw Error("Sign-in failed. Check your email and password.");
        token=(await res.json()).idToken;
      }
      const current=await verify(token);
      sessionStorage.setItem(storageKey,token);
      setPassword("");setVisible(false);
      if(!location.hash || location.hash==="#login" || (current.role==="manager" && location.hash==="#desk"))location.hash=current.role==="manager"?"approvals":"desk";
      setSession(current);
    }catch(e){setError(e instanceof Error?e.message:"Sign-in failed. Please try again.");}
    finally{setBusy(false);}
  }
  if(config && session)return children(config,session,signOut);
  return <main className="login-page">
    <section className="login-story" aria-label="Vyapaar Saathi">
      <div className="login-brand"><span><AudioLines size={27}/></span>Vyapaar Saathi</div>
      <div className="login-headline" lang="hi-Latn">Boliye.<br/><em>Order ho jayega.</em></div>
      <VoiceArt/>
      <div className="login-credit">AI Medha</div>
    </section>
    <section className="login-panel">
      <button className="login-language" type="button" onClick={()=>{setHi(!hi);localStorage.language=hi?"en":"hi"}}><Languages size={16}/>{hi?"English":"हिन्दी"}</button>
      <form className="signin-form" onSubmit={submit} lang={hi?"hi":"en"} aria-labelledby="signin-title">
        <div className="signin-icon"><Warehouse size={24}/></div>
        <h1 id="signin-title">{copy("Workspace sign in","वर्कस्पेस साइन इन")}</h1>
        <p>{config?.local?copy("Choose a demo role to enter your local workspace.","लोकल वर्कस्पेस खोलने के लिए डेमो भूमिका चुनें।"):copy("Sign in to your distributor workspace.","अपने डिस्ट्रीब्यूटर वर्कस्पेस में साइन इन करें।")}</p>
        {loading?<div role="status">{copy("Loading sign-in…","साइन इन लोड हो रहा है…")}</div>:config?.local?
          <fieldset className="role-options"><legend>{copy("Demo role","डेमो भूमिका")}</legend>
          {(["clerk","manager"] as const).map(r=>{const Icon=r==="clerk"?Headphones:ShieldCheck;return <label key={r} className={"role-option "+(role===r?"chosen":"")}>
            <input type="radio" name="role" value={r} checked={role===r} onChange={()=>setRole(r)}/>
            <span className="role-icon"><Icon size={21}/></span>
            <span><strong>{r==="clerk"?copy("Order clerk","ऑर्डर क्लर्क"):copy("Manager","मैनेजर")}</strong><small>{r==="clerk"?copy("Create and review retailer orders","रिटेलर ऑर्डर बनाएँ और देखें"):copy("Review credit approvals and exceptions","क्रेडिट स्वीकृतियाँ और अपवाद देखें")}</small></span>
            <span className="role-radio" aria-hidden="true">{role===r&&<Check size={12}/>}</span>
          </label>})}</fieldset>:config&&<>
          <label>{copy("Email address","ईमेल पता")}<input type="email" autoComplete="username" required value={email} onChange={e=>setEmail(e.target.value)} /></label>
          <label htmlFor="signin-password">{copy("Password","पासवर्ड")}</label><div className="password-box"><input id="signin-password" type={visible?"text":"password"} autoComplete="current-password" required value={password} onChange={e=>setPassword(e.target.value)}/><button type="button" aria-label={visible?"Hide password":"Show password"} onClick={()=>setVisible(!visible)}>{visible?<EyeOff size={17}/>:<Eye size={17}/>}</button></div>
        </>}
        {config?.setupRequired&&<div role="status" className="signin-error">{copy("Workspace sign-in is awaiting Google Cloud configuration.","वर्कस्पेस साइन इन के लिए Google Cloud सेटअप शेष है।")}</div>}
        {error&&<div role="alert" className="signin-error">{error}</div>}
        {!loading && (config?<button className="signin-submit" disabled={busy||config.setupRequired}>{busy?copy("Signing in…","साइन इन हो रहा है…"):copy("Sign in","साइन इन करें")}<ArrowRight size={18}/></button>:<button type="button" className="signin-submit" onClick={()=>setAttempt(i=>i+1)}>Retry</button>)}
      </form>
    </section>
  </main>;
}
