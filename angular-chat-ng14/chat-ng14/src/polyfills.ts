import 'zone.js';

// Fix for sockjs-client using Node.js 'global' in the browser
(window as any).global = window;