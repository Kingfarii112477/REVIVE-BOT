// The page may only run scripts of this site. The video library starts its workers from generated code unless it is given a file.
import url from '../../../node_modules/mediabunny/dist/bundles/mediabunny.worker.js?url&no-inline';

globalThis[Symbol.for('mediabunny:workerUrl')] = url;
