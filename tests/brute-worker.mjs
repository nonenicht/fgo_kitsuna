import { parentPort } from 'node:worker_threads';
import { bruteForce } from './brute.js';

parentPort.on('message', input => parentPort.postMessage(bruteForce(input)));
