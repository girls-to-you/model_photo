import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "./config.js";
const configured = Boolean(SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY);
let client = null;
// supabase-js is served from this site (assets/js/vendor), so the CSP can forbid third-party scripts.
function loadLib() {
  if (window.supabase) return Promise.resolve(window.supabase);
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = new URL("./vendor/supabase.js", import.meta.url).href;
    s.onload = () => (window.supabase ? resolve(window.supabase) : reject(new Error("Sign-in library failed to start.")));
    s.onerror = () => reject(new Error("Could not load the sign-in library."));
    document.head.append(s);
  });
}
async function sb() {
  if (!configured) throw new Error("The store backend is not configured yet.");
  if (!client) {
    const { createClient } = await loadLib();
    client = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
  }
  return client;
}
// Passwords are handled entirely by Supabase Auth; they are never stored by this site.
export async function signUp({ username, email, password }) {
  const { data: free, error: e0 } = await (await sb()).rpc("username_available", { p_username: username });
  if (e0) throw e0;
  if (!free) throw new Error("This username is already taken.");
  const { data, error } = await (await sb()).auth.signUp({ email, password, options: { data: { username }, emailRedirectTo: location.origin + location.pathname.replace(/[^/]*$/, "login.html") } });
  if (error) throw error;
  // With "Confirm email" off Supabase returns a session at once; with it on, the user must confirm first.
  return data.session ? { redirect: true } : { text: "Check your email to confirm your account." };
}
export async function signIn({ email, password }) {
  const { error } = await (await sb()).auth.signInWithPassword({ email, password });
  if (error) throw error;
  return { redirect: true };
}
export async function resetPassword(email) {
  const { error } = await (await sb()).auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname.replace(/[^/]*$/, "login.html") });
  if (error) throw error;
}
// Wires a form to a handler, shows errors/success in the form's [data-msg] element.
export function bindForm(id, handler, okText, onOk) {
  const f = document.getElementById(id), msg = f.querySelector("[data-msg]"), btn = f.querySelector("button");
  f.addEventListener("submit", async e => {
    e.preventDefault(); msg.className = "msg"; msg.textContent = ""; btn.disabled = true;
    try {
      const r = await handler(Object.fromEntries(new FormData(f)));
      if (r && r.redirect) { location.href = "./"; return; }   // main page
      msg.textContent = (r && r.text) || okText; msg.classList.add("ok"); onOk && onOk();
    }
    catch (err) { msg.textContent = err.message; msg.classList.add("err"); }
    btn.disabled = false;
  });
}
export async function getToken() {
  if (!configured) return null;
  const { data } = await (await sb()).auth.getSession();
  return data.session ? data.session.access_token : null;
}
export async function getUser() {
  if (!configured) return null;
  const { data } = await (await sb()).auth.getSession();
  return data.session ? data.session.user : null;
}
export async function signOut() { await (await sb()).auth.signOut(); }
