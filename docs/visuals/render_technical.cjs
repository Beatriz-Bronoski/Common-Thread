// Install sharp in your local tooling environment, then run this script.
const path = require('node:path');
const sharp = require('sharp');
sharp(path.join(__dirname, 'commonthread-architecture-technical.svg'), { density: 144 })
  .png().toFile(path.join(__dirname, 'commonthread-architecture-technical.png'))
  .then(() => console.log('Rendered 4400 × 3160 PNG'));
