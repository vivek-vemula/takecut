'use strict';

const { execFile, spawn } = require('child_process');
const { promisify } = require('util');
const { isAbsolute } = require('path');
const run = promisify(execFile);

function rate(value) {
  const [num, den] = value.split('/').map(Number);
  return num / den;
}

async function probe(path) {
  if (!isAbsolute(path)) throw new Error('Choose a local video file with an absolute path.');
  const entries = 'stream=codec_type,width,height,r_frame_rate,avg_frame_rate,nb_frames,start_time,duration,channels,sample_rate:stream_disposition=attached_pic:stream_side_data=rotation:format=duration';
  const { stdout } = await run('/opt/homebrew/bin/ffprobe', [
    '-v', 'error', '-protocol_whitelist', 'file', '-of', 'json', '-show_entries', entries, path
  ], { maxBuffer: 1024 * 1024 });
  const { streams, format } = JSON.parse(stdout);
  const videos = streams.filter(s => s.codec_type === 'video' && !s.disposition.attached_pic);
  const audio = streams.filter(s => s.codec_type === 'audio');
  if (videos.length !== 1 || audio.length !== 1 || ![1, 2].includes(audio[0].channels)) {
    throw new Error('Choose a video with one video stream and one mono or stereo audio stream.');
  }
  const video = videos[0];
  const { width, height } = video;
  const { channels, sample_rate } = audio[0];
  const sampleRate = Number(sample_rate);
  const nominal = rate(video.r_frame_rate);
  const avg = rate(video.avg_frame_rate);
  const ntsc = [24000, 30000, 48000, 60000, 120000].map(n => n / 1001);
  const fps = ntsc.concat(Math.round(nominal)).find(f => f > 0 && f <= 240 && Math.abs(f - nominal) < 0.0005);
  const duration = Number(video.duration || format.duration);
  if (!fps || (avg > 0 && Math.abs(avg - fps) * duration > 1)) {
    throw new Error('Transcode this clip to a constant frame rate such as 23.976, 25, 29.97 or 30 fps.');
  }
  const frames = Number(video.nb_frames) || Math.round(duration * fps);
  if (!(width > 0 && height > 0 && sampleRate > 0 && Number.isSafeInteger(frames) && frames > 0)) {
    throw new Error('Could not read the video dimensions, duration or audio sample rate.');
  }
  if (Math.abs(Number(video.start_time) - Number(audio[0].start_time)) * fps > 1) {
    throw new Error('The audio and video start at different times. Export a synchronized clip before editing.');
  }
  const rotated = (video.side_data_list || []).some(s => Math.abs(s.rotation) === 90);
  return { path, width: rotated ? height : width, height: rotated ? width : height, fps, frames, channels, sampleRate };
}

async function detect(media, { threshold, minSilence }) {
  if (!Number.isFinite(threshold) || threshold >= 0 || !Number.isFinite(minSilence) || minSilence <= 0) {
    throw new RangeError('Use a negative threshold in dB and a positive minimum silence in seconds.');
  }
  const filter = [
    'asetpts=PTS-STARTPTS',
    'apad=whole_dur=' + (media.frames / media.fps).toFixed(6),
    'silencedetect=noise=' + threshold + 'dB:d=' + minSilence
  ].join(',');
  return new Promise((resolve, reject) => {
    const child = spawn('/opt/homebrew/bin/ffmpeg', [
      '-nostdin', '-nostats', '-hide_banner', '-xerror', '-protocol_whitelist', 'file', '-i', media.path,
      '-map', '0:a:0', '-af', filter, '-f', 'null', '-'
    ], { stdio: ['ignore', 'ignore', 'pipe'] });
    const gaps = [];
    let start = null;
    let partial = '';
    let tail = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', chunk => {
      tail = (tail + chunk).slice(-1024);
      const lines = (partial + chunk).split('\n');
      partial = lines.pop().slice(-1024);
      for (const line of lines) {
        const event = /^\[(?:Parsed_)?silencedetect[^\]]*\]\s+silence_(start|end):\s+(\S+)/.exec(line);
        if (!event) continue;
        const time = Number(event[2]);
        if (event[1] === 'start') start = time;
        else if (start !== null) {
          gaps.push({ start, end: time });
          start = null;
        }
      }
    });
    child.on('error', reject);
    child.on('close', code => {
      if (code !== 0) reject(new Error('FFmpeg could not analyze audio. ' + tail.trim()));
      else resolve(gaps);
    });
  });
}

// Convert source seconds once, then subtract the union of cuts in half-open frame coordinates.
function plan(media, silences, { start = 0, end = null, padding = 0, removals = [] } = {}) {
  if (!Number.isFinite(start) || start < 0 || (end !== null && !Number.isFinite(end)) ||
      !Number.isFinite(padding) || padding < 0) {
    throw new RangeError('Use valid trim times and nonnegative padding in seconds.');
  }
  const frame = time => Math.round(time * media.fps + 1e-7); // Stabilize half-frame ties after subtracting padding.
  const first = frame(start);
  const last = end === null ? media.frames : Math.min(media.frames, frame(end));
  if (first >= last) throw new RangeError('Select a range of at least one frame within the clip.');
  const cuts = [];
  function addCut(range, pad) {
    if (!Number.isFinite(range.start) || !Number.isFinite(range.end) || range.end < range.start) {
      throw new RangeError('An edit has invalid source times.');
    }
    const left = frame(range.start) <= first ? first : frame(range.start + pad);
    const right = frame(range.end) >= last ? last : frame(range.end - pad);
    if (left < right) cuts.push({ start: left, end: right });
  }
  for (const range of silences) addCut(range, padding);
  for (const range of removals) addCut(range, 0);
  cuts.sort((a, b) => a.start - b.start);
  const keeps = [];
  let cursor = first;
  for (const cut of cuts) {
    if (cursor < cut.start) keeps.push({ start: cursor, end: cut.start });
    cursor = Math.max(cursor, cut.end);
  }
  if (cursor < last) keeps.push({ start: cursor, end: last });
  return keeps;
}

module.exports = { probe, detect, plan };
