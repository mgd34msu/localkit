// Certificates for the tests, made with OpenSSL 3 (valid until about 2087), and a maker for RSA certificates.
import forge from 'node-forge';

const block = (label, base64) => `-----BEGIN ${label}-----\n${base64.match(/.{1,64}/g).join('\n')}\n-----END ${label}-----\n`;
export const bytesOfPem = (pem) => Buffer.from(pem.replace(/-----[^-]+-----|\s/g, ''), 'base64');

// site.test (P-256, organization in UTF-8), signed by Test Issuer, signed by Test Root.
export const leaf = block('CERTIFICATE', 'MIICAzCCAamgAwIBAgIUbpNhPf9IXFC7n24Swr5J9lOnOTcwCgYIKoZIzj0EAwIwFjEUMBIGA1UEAwwLVGVzdCBJc3N1ZXIwIBcNMjYxMjI0MDcyOTU4WhgPMjA4NzAzMTkwNzI5NThaMCsxFTATBgNVBAoMDE3DvGxsZXIgR21iSDESMBAGA1UEAwwJc2l0ZS50ZXN0MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAErcUjOrWp44hWFUkm5nfXmdu9iLcH56k9kuwVWvOH9p4uAQoIh7wIXBr1SJlBk+ZO0Vgu8zo6UTqW3BtRgPOXhaOBvTCBujAJBgNVHRMEAjAAMG0GA1UdEQRmMGSCCXNpdGUudGVzdIILKi5zaXRlLnRlc3SHBMCoARSHECABDbgAAAAAAAAAAAAAAAGBC2FAc2l0ZS50ZXN0hhNodHRwczovL3NpdGUudGVzdC94pBAwDjEMMAoGA1UEAwwDZGlyMB0GA1UdDgQWBBRRKw2o/XCJGBdjnjw1PCUvqaKOzDAfBgNVHSMEGDAWgBSPso/W18BhFppDQK/PwCHWsTY76jAKBggqhkjOPQQDAgNIADBFAiEA2yLWeV8J1zEi9WGGkvAgj+Cg5Yx7S3fBiIxim+jXkGUCIA9ivHVuTYXZwSFbHQ/xscD1YHIRLrzgaoJxPkRR0X1p');
export const issuer = block('CERTIFICATE', 'MIIBkTCCATegAwIBAgIUbXEs288Ky0C+91XpfAdD83l0TDEwCgYIKoZIzj0EAwIwFDESMBAGA1UEAwwJVGVzdCBSb290MCAXDTI2MTIyNDA3Mjk1OFoYDzIwODkxMjEzMDcyOTU4WjAWMRQwEgYDVQQDDAtUZXN0IElzc3VlcjBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IABKhvof1dhZog6hQ+O2BW3nrhlStx+UOLaKMP/MdtGSGGvssutT0cNhUGH41X7/+dx6Hb8+O+EfYWI4bZsOqWqaKjYzBhMA8GA1UdEwEB/wQFMAMBAf8wDgYDVR0PAQH/BAQDAgEGMB0GA1UdDgQWBBSPso/W18BhFppDQK/PwCHWsTY76jAfBgNVHSMEGDAWgBTVnhFF8PbXo/W8U9wtg6VGmlbh1jAKBggqhkjOPQQDAgNIADBFAiBxfp2uVkPMMsHSuqnsShsIHWP6E3OFeYVjcFVS5AKDywIhAPN0o3Vbt0BMGFf/7fXyy5YySGdu99eRZGfpG9EIpNbK');
export const root = block('CERTIFICATE', 'MIIBbjCCARSgAwIBAgIUOwA94u+3mZ51/Dcp6ujTGpHj30wwCgYIKoZIzj0EAwIwFDESMBAGA1UEAwwJVGVzdCBSb290MCAXDTI2MTIyNDA3Mjk1OFoYDzIwODkxMjEzMDcyOTU4WjAUMRIwEAYDVQQDDAlUZXN0IFJvb3QwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAAQ0FF9U9LYQNky8wyMNGTPdSuZw8+oRzR4VECq8lrwOzwEQ9TeiHCMH7HA463D5oSA0TdYoQd1NwP0K2HBi3uVLo0IwQDAPBgNVHRMBAf8EBTADAQH/MA4GA1UdDwEB/wQEAwIBBjAdBgNVHQ4EFgQU1Z4RRfD216P1vFPcLYOlRppW4dYwCgYIKoZIzj0EAwIDSAAwRQIgDt4DWYpcOsZnFhhMFjMU8vT5ZmewoTDHZxPKyh71S1oCIQCviyqnupuTZ0nvJoEtpYSe1GX3lA76HhfFFrPaH6wHCw==');
// CN=東京.example, L=Łódź, written as BMPString.
export const bmpNames = block('CERTIFICATE', 'MIIBiDCCAS+gAwIBAgIUUq9fyPW1iPatf/xtf9CFZcPjWa0wCgYIKoZIzj0EAwIwMjEdMBsGA1UEAx4UZ3FOrAAuAGUAeABhAG0AcABsAGUxETAPBgNVBAceCAFBAPMAZAF6MCAXDTI2MTIyNDA3Mjg1OVoYDzIwODkxMjEzMDcyODU5WjAyMR0wGwYDVQQDHhRncU6sAC4AZQB4AGEAbQBwAGwAZTERMA8GA1UEBx4IAUEA8wBkAXowWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAAStxSM6tanjiFYVSSbmd9eZ272ItwfnqT2S7BVa84f2ni4BCgiHvAhcGvVImUGT5k7RWC7zOjpROpbcG1GA85eFoyEwHzAdBgNVHQ4EFgQUUSsNqP1wiRgXY548NTwlL6mijswwCgYIKoZIzj0EAwIDRwAwRAIgU7aNr/u3p9aqA2DWY0SGtvSKEYL+/UYRaI+VV7Igx2wCIAMcNbMioVAHT5mM/u+NcH3aDtEmqtDGByeq+278LqWt');
export const ed25519 = block('CERTIFICATE', 'MIIBOjCB7aADAgECAhRED2GOSDXOEoHCGd8dLWNlBwDBajAFBgMrZXAwEjEQMA4GA1UEAwwHZWQudGVzdDAgFw0yNjEyMjQwNzI4NTlaGA8yMDg5MTIxMzA3Mjg1OVowEjEQMA4GA1UEAwwHZWQudGVzdDAqMAUGAytlcAMhAAz3bsksVjEiR6/eMfbXaEJjwCXgvD1lSiDWiS2jzqdxo1MwUTAdBgNVHQ4EFgQUdSmLCxypX+/43zBnCqrjDJRhfb4wHwYDVR0jBBgwFoAUdSmLCxypX+/43zBnCqrjDJRhfb4wDwYDVR0TAQH/BAUwAwEB/zAFBgMrZXADQQBFl8RFVAjmrdYaxxBDJy37wUBLPCqrIh51A7zHgllSH/rps8AFoHd7Vyzr0IXeVo6pvO2ndb6QbLB0LEnQ2OwJ');
export const leafFingerprint = '10:04:EF:A2:46:EF:89:E7:AF:C8:09:94:61:F1:E2:65:5C:63:49:DC:03:19:B0:C9:92:5E:D7:39:DD:80:D3:82';
// The Ed25519 certificate and its key as a .p12 file.
export const pkcs12 = Buffer.from('MIIDjgIBAzCCAzwGCSqGSIb3DQEHAaCCAy0EggMpMIIDJTCCAioGCSqGSIb3DQEHBqCCAhswggIXAgEAMIICEAYJKoZIhvcNAQcBMF8GCSqGSIb3DQEFDTBSMDEGCSqGSIb3DQEFDDAkBBBvfSo7pgvMNlOAjqIf5TtrAgIIADAMBggqhkiG9w0CCQUAMB0GCWCGSAFlAwQBKgQQU6jHNlIBMLhwQnBmlU92EoCCAaAH0R7F6/qwBvDVXyqSjorie1H1H3kAQdGaZnNNhyswidyHfckgodW59qA4yyeCjLlJ69SRg4LTtQ7tqP12DLxk2YjBBwoWrtAjS9m1WzTiiLcG3+ZO3hHEj746hTJR41YlK2XS4SSMQ4lH9ZXUdOCnTvhw18loYgy3urOyU9N04P7FyiEK2f/4pIVtDPivbpxmXGFwEbyug+3V1HGmcCk/drO4JT6SMngsW/8BXLVshoWp+55L4vLXvvB2hFKWyvQpCaXiPCKFhbzfj2BSkP/G/9sJm0NI7XbgJZWgnRZoN/jCoe8qBQJppHG83+AzAmYxFeOV+XSvz9WX8MismwN1EQOeF0Qw9qHbR8FGCeyYg0yfqLZ/1HSm3ibZWh5lxapnrDMtDd69lemuzMSivvt9VIEsQNSvoG0f+E+HMssRy3ixWAiofAA1cGIEu13Gor0jkuSYq50T/UPYw9ky4tsM+ZwTn18nkVs7WMCkiWPbHL0L+t3Yjze2CevpOcfHGhtHLttg4oarsLnyR/DuMgd/ijJWiApcKeIb5cp5iKURuDCB9AYJKoZIhvcNAQcBoIHmBIHjMIHgMIHdBgsqhkiG9w0BDAoBAqCBpjCBozBfBgkqhkiG9w0BBQ0wUjAxBgkqhkiG9w0BBQwwJAQQ2NBRCTVrL6v7288UgvzZvQICCAAwDAYIKoZIhvcNAgkFADAdBglghkgBZQMEASoEEPxUFqg+oi3y3/ZdC2EX1fYEQGpypsWR4YFILV7bDxAYmlJM8x65kYH4LBn3UhfK1z1Ic/5eJfe1YzbT1OwEFiI+4SMzVESyDrjqDh8xSiKhGv4xJTAjBgkqhkiG9w0BCRUxFgQUdJqgwF5hYZkDcoXPY1zzpItjogkwSTAxMA0GCWCGSAFlAwQCAQUABCAqojD7UPPHP/YMVygmo3LqCiH2kXHZdKx3a4pbbmur+gQQE/juVCbAgtcXeVqKmJN+TgICCAA=', 'base64');

let keys;
/** An RSA certificate. Without an issuer it signs itself. Days count from now and may be negative or fractions. */
export function makeCertificate(name, { issuer = name, ca = false, from = -1, to = 365 } = {}) {
  keys ??= forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01';
  cert.validity.notBefore = new Date(Date.now() + from * 86400000);
  cert.validity.notAfter = new Date(Date.now() + to * 86400000);
  cert.setSubject([{ name: 'commonName', value: name }]);
  cert.setIssuer([{ name: 'commonName', value: issuer }]);
  cert.setExtensions([{ name: 'basicConstraints', cA: ca }]);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  return forge.pki.certificateToPem(cert);
}
