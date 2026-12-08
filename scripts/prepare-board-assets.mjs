import {cp,mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
// Serve fonts with the app so the whiteboard also works without a public CDN.
const source=new URL('../node_modules/@excalidraw/excalidraw/dist/prod/fonts/',import.meta.url);
const target=new URL('../public/excalidraw/fonts/',import.meta.url);
await mkdir(target,{recursive:true});
await cp(fileURLToPath(source),fileURLToPath(target),{recursive:true});
