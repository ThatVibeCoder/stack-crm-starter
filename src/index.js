// The app that goes online. It only knows one way in: the login in login.js.
// The made-up login for your own computer is in local.js, which is never published.
import { createApp } from './app.js';
import { accessLogin } from './login.js';

export default createApp(accessLogin, (url, init) => fetch(url, init));
