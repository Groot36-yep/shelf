/*
 * Shelf desktop — FFmpeg input protocol whitelist.
 *
 * Every local-file FFmpeg call is locked to the `file` protocol so crafted inputs or URLs can never
 * make FFmpeg reach out over the network. Only remoteread.js's ephemeral loopback proxy URL
 * (http://127.0.0.1:<port>/<32-hex-token>) is allowed `file,http,tcp`.
 */
'use strict';

const LOOPBACK = /^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{32}$/;

function protocolArgs(input) {
  return ['-protocol_whitelist', LOOPBACK.test(String(input || '')) ? 'file,http,tcp' : 'file'];
}

module.exports = { protocolArgs, LOOPBACK };
