/*!
 * BloodExtractor: one mistake in FFmpeg put right when it is loaded. Licensed GPL-2.0-only.
 *
 * FFmpeg's DTS writer spoils the bass channel of 5.1 sound: the row for 5.1 in its table of channel
 * orders (channel_reorder_lfe[9] in libavcodec/dcaenc.h, versions 5.1 to 6.1 at least) has no entry for
 * it, so the bass is filtered together with what the right surround played before. The table is plain
 * data in the compiled file: setting that one byte is the same as writing 3 where the source says -1.
 * lib/ffmpeg/ffmpeg-core.wasm itself stays the file BloodReEncoder and BloodConvert use; the next build
 * has the fix in its source (tools/bloodconvert/ffmpeg-5.1/bloodflow.patch on BloodFlow's main branch).
 *
 *   FFmpegFix.dtsBass(bytes) -> true when it set the entry, false when there is nothing to put right
 */
(function (root) {
  'use strict';
  // the rows for 5.1 (nothing at its sixth place) and for the layout after it
  var ROW = [2, 0, 1, 4, 5, 255, 255, 255, 255, 3, 4, 0, 1, 5, 6, 255, 255, 255], ENTRY = 5, BASS = 3;
  var AT = 24055904; // where it is in the FFmpeg this module has

  function isRow(bytes, at) {
    for (var i = 0; i < ROW.length; i++) if (bytes[at + i] !== ROW[i]) return false;
    return true;
  }
  function dtsBass(bytes) {
    var at = isRow(bytes, AT) ? AT : -1;
    for (var i = bytes.indexOf(2); at < 0 && i >= 0; i = bytes.indexOf(2, i + 1)) if (isRow(bytes, i)) at = i;
    if (at < 0) return false;
    bytes[at + ENTRY] = BASS;
    return true;
  }

  root.FFmpegFix = { dtsBass: dtsBass };
})(typeof self !== 'undefined' ? self : this);
