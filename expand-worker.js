'use strict';

importScripts('lib/pdf-lib.min.js', 'expandCore.js');

self.onmessage = async ({ data: { bytes, options } }) => {
  try {
    const result = await self.ExpandCore.expandPDF(self.PDFLib, bytes, options);
    self.postMessage({ bytes: result }, [result.buffer]);
  } catch (error) {
    self.postMessage({
      error: error.name === 'EncryptedPDFError' ? '请先解除 PDF 的加密保护' : error.message,
    });
  }
};
