// The page the host serves to a browser without a valid account cookie: log in or create an account, then location.replace('/').
// Posts JSON to /__login or /__register (serve.mjs). Its only other requests are the PUBLIC key art, manifest and icons (no login needed).
// Inline CSS + JS, system fonts only (the wordmark copies the title screen's look from game/src/ui/title.css).
const BG = '/assets/backgrounds/title-keyart';
const eye = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>';
const pwField = (id, label, ac) => `<label class="f" for="${id}"><span>${label}</span><span class="pw"><input id="${id}" name="${id}" type="password" autocomplete="${ac}"
  minlength="6" maxlength="128" required${ac === 'new-password' ? ' passwordrules="minlength: 6; maxlength: 128;"' : ''}><button type="button" class="eye" aria-label="Show password" aria-pressed="false">${eye}</button></span></label>`;
const userField = (id) => `<label class="f" for="${id}"><span>Username</span><input id="${id}" name="username" type="text" autocomplete="username"
  autocapitalize="none" autocorrect="off" spellcheck="false" maxlength="20" required></label>`;

export const loginPage = () => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Skyreach</title>
<meta name="theme-color" content="#0d1226"><link rel="manifest" href="/manifest.webmanifest">
<link rel="apple-touch-icon" href="/icons/icon-180.png"><meta name="apple-mobile-web-app-capable" content="yes">
<link rel="preload" as="image" href="${BG}-tall.webp" media="(orientation: portrait)"><link rel="preload" as="image" href="${BG}-wide.webp" media="(orientation: landscape)">
<style>
:root{--disp:ui-rounded,'SF Pro Rounded','Avenir Next Rounded','Avenir Next','Segoe UI Black','Trebuchet MS',system-ui,sans-serif;--text:system-ui,-apple-system,'Segoe UI',Roboto,'Helvetica Neue',sans-serif;--gold:#ffd56a}
*,*::before,*::after{box-sizing:border-box;margin:0}
html,body{min-height:100%;background:#04060f;color:#f2f6ff;font:400 16px/1.4 var(--text);-webkit-text-size-adjust:100%;-webkit-tap-highlight-color:transparent}
.bg{position:fixed;inset:0;background:url(${BG}-wide.webp) 50% 62%/cover no-repeat,linear-gradient(180deg,#3d6fb5,#8fb4d8 32%,#f4c56e 62%,#5d6f8e 82%,#1d2742)}
.bg::after{content:'';position:absolute;inset:0;background:linear-gradient(180deg,rgba(8,14,38,.55) 0%,rgba(8,14,38,.18) 30%,rgba(4,8,22,.35) 60%,rgba(4,8,22,.82) 100%)}
@media (orientation:portrait){.bg{background-image:url(${BG}-tall.webp),linear-gradient(180deg,#3d6fb5,#8fb4d8 32%,#f4c56e 62%,#5d6f8e 82%,#1d2742);background-position:50% 50%}}
main{position:relative;min-height:100vh;min-height:100dvh;display:flex;flex-direction:column;align-items:center;gap:clamp(18px,4vh,40px);
  padding:calc(env(safe-area-inset-top,0px) + clamp(28px,7vh,90px)) max(16px,env(safe-area-inset-right,0px)) calc(env(safe-area-inset-bottom,0px) + 14px) max(16px,env(safe-area-inset-left,0px))}
.hero{display:flex;flex-direction:column;align-items:center;gap:10px;text-align:center}
.logo{position:relative;display:inline-block;font:900 clamp(46px,15vw,92px)/1 var(--disp);letter-spacing:.015em;white-space:nowrap}
.logo::before{content:attr(data-t);position:absolute;left:0;top:0;color:#0d1740;z-index:-1;
  text-shadow:.05em 0 0 #0d1740,-.05em 0 0 #0d1740,0 .05em 0 #0d1740,0 -.05em 0 #0d1740,.036em .036em 0 #0d1740,-.036em .036em 0 #0d1740,.036em -.036em 0 #0d1740,-.036em -.036em 0 #0d1740,0 .09em .04em rgba(5,8,24,.75),0 .12em .3em rgba(0,0,0,.55),0 0 .34em rgba(255,190,80,.55)}
.logo span{color:transparent;-webkit-text-fill-color:transparent;background:linear-gradient(180deg,#fff 0%,#eaf7ff 24%,#ffeaa6 50%,#ffc84a 76%,#ea8e22 100%);-webkit-background-clip:text;background-clip:text}
.hero{isolation:isolate}
.tag{display:flex;align-items:center;gap:.9em;font:800 clamp(12px,3.5vw,15px)/1.2 var(--text);letter-spacing:.3em;text-transform:uppercase;color:#fff;text-shadow:0 1px 2px rgba(5,10,30,.95),0 0 10px rgba(5,10,30,.8)}
.tag::before,.tag::after{content:'';width:clamp(22px,8vw,56px);height:2px;background:linear-gradient(90deg,transparent,rgba(255,224,150,.95))}
.tag::after{transform:scaleX(-1)}
.card{width:min(100%,400px);margin-top:auto;padding:18px 18px 20px;border-radius:24px;background:rgba(8,13,32,.74);
  -webkit-backdrop-filter:blur(14px) saturate(1.2);backdrop-filter:blur(14px) saturate(1.2);box-shadow:inset 0 0 0 1px rgba(255,255,255,.14),0 18px 50px rgba(0,0,0,.5)}
.tabs{display:grid;grid-template-columns:1fr 1fr;gap:4px;padding:4px;border-radius:999px;background:rgba(255,255,255,.07);margin-bottom:16px}
.tabs button{font:700 15px/1 var(--text);color:#b9c6e6;background:none;border:0;border-radius:999px;min-height:42px;cursor:pointer}
.tabs button[aria-selected=true]{color:#1d1300;background:linear-gradient(180deg,#fff3c2,#ffd56a 60%,#f7b23a);box-shadow:0 2px 10px rgba(255,170,40,.3)}
form{display:grid;gap:12px}form[hidden]{display:none}
.f{display:grid;gap:6px}.f>span:first-child{font:700 13px/1 var(--text);letter-spacing:.06em;text-transform:uppercase;color:#c9d5f2}
input{width:100%;font:500 16px/1.2 var(--text);color:#fff;background:rgba(3,7,20,.6);border:1px solid rgba(160,180,230,.28);border-radius:14px;padding:14px 16px;min-height:52px;outline:none}
input:focus{border-color:var(--gold);box-shadow:0 0 0 3px rgba(255,213,106,.25)}
input[aria-invalid=true]{border-color:#ff8c78}
.pw{position:relative;display:block}.pw input{padding-right:54px}
.eye{position:absolute;right:4px;top:50%;transform:translateY(-50%);width:46px;height:44px;display:grid;place-items:center;background:none;border:0;border-radius:12px;color:#9fb0d6;cursor:pointer}
.eye svg{width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.eye[aria-pressed=true]{color:var(--gold)}
.go{margin-top:4px;min-height:56px;border:0;border-radius:999px;cursor:pointer;font:900 17px/1 var(--disp);letter-spacing:.14em;text-transform:uppercase;color:#2b1a00;
  background:linear-gradient(180deg,#fff3c2 0%,#ffd56a 42%,#f7a826 100%);box-shadow:inset 0 2px 0 rgba(255,255,255,.75),inset 0 -4px 0 rgba(150,80,0,.35),0 10px 28px rgba(255,160,30,.32),0 4px 10px rgba(0,0,0,.45)}
.go:active{transform:scale(.97)}.go:disabled{filter:saturate(.4) brightness(.8);cursor:progress}
button:focus-visible{outline:3px solid #fff;outline-offset:3px}
.err{min-height:1.4em;font:600 14px/1.4 var(--text);color:#ffb1a3;text-align:center}
.alt{font-size:14px;color:#aebbdc;text-align:center}.alt button{font:inherit;font-weight:700;color:var(--gold);background:none;border:0;padding:6px;cursor:pointer;text-decoration:underline;text-underline-offset:3px}
.hint{font-size:13px;color:#8e9cc0;text-align:center}
footer{font:700 12px/1.5 var(--text);letter-spacing:.06em;color:#eef4ff;text-shadow:0 1px 3px rgba(0,0,0,.9)}
@media (orientation:landscape) and (min-width:820px){
  main{flex-direction:row;justify-content:space-between;align-items:center;padding-left:max(6vw,24px);padding-right:max(6vw,24px)}
  .hero{align-items:flex-start;text-align:left;align-self:flex-start;margin-top:4vh}.logo{font-size:clamp(64px,7vw,110px)}
  .card{margin:0}footer{position:absolute;left:0;right:0;bottom:calc(env(safe-area-inset-bottom,0px) + 12px);text-align:center}}
@media (prefers-reduced-motion:reduce){.go:active{transform:none}}
</style></head><body><div class="bg" aria-hidden="true"></div><main>
<div class="hero"><h1 class="logo" data-t="SKYREACH"><span>SKYREACH</span></h1><p class="tag"><span>Climb the endless sky</span></p></div>
<section class="card" aria-label="Account">
<div class="tabs" role="tablist"><button type="button" role="tab" id="t-login" aria-controls="login" aria-selected="true">Log in</button><button type="button" role="tab" id="t-register" aria-controls="register" aria-selected="false">Create account</button></div>
<form id="login" role="tabpanel" aria-labelledby="t-login" novalidate>${userField('lu')}${pwField('lp', 'Password', 'current-password')}
<button class="go" type="submit">Log in</button><p class="err" role="alert"></p><p class="alt">New here? <button type="button" data-tab="register">Create an account</button></p></form>
<form id="register" role="tabpanel" aria-labelledby="t-register" novalidate hidden>${userField('ru')}${pwField('rp', 'Password', 'new-password')}${pwField('rc', 'Confirm password', 'new-password')}
<p class="hint">3 to 20 letters, numbers, - or _. Your progress is saved to this name.</p>
<button class="go" type="submit">Create account</button><p class="err" role="alert"></p><p class="alt">Have an account? <button type="button" data-tab="login">Log in</button></p></form>
</section><footer>Hunter Lee Productions</footer></main>
<script>
(() => {
  const $ = (s, r = document) => r.querySelector(s), forms = { login: $('#login'), register: $('#register') };
  const tab = (k) => {
    for (const [n, f] of Object.entries(forms)) { f.hidden = n !== k; $('#t-' + n).setAttribute('aria-selected', String(n === k)); }
    if (matchMedia('(pointer: fine)').matches) $('input', forms[k]).focus();
  };
  document.querySelectorAll('[role=tab]').forEach((b) => b.addEventListener('click', () => tab(b.id.slice(2))));
  document.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => tab(b.dataset.tab)));
  document.querySelectorAll('.eye').forEach((b) => b.addEventListener('click', () => {
    const i = b.previousElementSibling, show = i.type === 'password';
    i.type = show ? 'text' : 'password'; b.setAttribute('aria-pressed', String(show)); b.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  }));
  const say = (f, msg, bad = []) => { $('.err', f).textContent = msg; f.querySelectorAll('input').forEach((i) => i.setAttribute('aria-invalid', String(bad.includes(i)))); };
  const MSG = { taken: 'That name is taken', bad_login: 'Wrong username or password', bad_username: 'Usernames are 3 to 20 letters, numbers, - or _',
    bad_password: 'Passwords are 6 to 128 characters', full: 'This test is full right now' };
  for (const [kind, f] of Object.entries(forms)) f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const [u, p, c] = f.querySelectorAll('input'), username = u.value.trim().toLowerCase(), password = p.value;
    if (kind === 'register') {
      if (!/^[a-z0-9_-]{3,20}$/.test(username)) return say(f, MSG.bad_username, [u]);
      if (password.length < 6 || password.length > 128) return say(f, MSG.bad_password, [p]);
      if (password !== c.value) return say(f, 'Passwords do not match', [c]);
    } else if (!username || !password) return say(f, 'Type your username and password', [!username ? u : p]);
    const go = $('.go', f); go.disabled = true; say(f, '');
    try {
      const r = await fetch('/__' + kind, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password }) });
      if (r.ok) return location.replace('/');
      const j = await r.json().catch(() => ({}));
      if (r.status === 429) { const s = Number(j.retryAfter) || 60; say(f, s <= 60 ? 'Too many tries, wait a minute' : 'Too many tries, try again in ' + Math.ceil(s / 60) + ' minutes'); }
      else say(f, MSG[j.error] || 'Something went wrong (' + r.status + ')', j.error === 'taken' ? [u] : j.error === 'bad_login' ? [u, p] : []);
    } catch { say(f, 'Could not reach the server'); }
    go.disabled = false;
  });
  if (matchMedia('(pointer: fine)').matches) $('#lu').focus();
})();
</script></body></html>`;
