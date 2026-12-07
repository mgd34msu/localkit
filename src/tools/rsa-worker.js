import forge from 'node-forge';

self.onmessage = ({ data: bits }) => {
  try {
    const { privateKey, publicKey } = forge.pki.rsa.generateKeyPair({ bits, e: 65537 });
    const pkcs8 = forge.pki.wrapRsaPrivateKey(forge.pki.privateKeyToAsn1(privateKey));
    self.postMessage({ output: [forge.pki.publicKeyToPem(publicKey), forge.pki.privateKeyInfoToPem(pkcs8)] });
  } catch (error) { self.postMessage({ error: error.message }); }
};
