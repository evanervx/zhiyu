// Generate a 17-second test signal locally. No public videos are part of these fixtures.
import fs from 'node:fs'
import {execFileSync} from 'node:child_process'
const folder='.tools/sample'
fs.mkdirSync(folder,{recursive:true})
const run=args=>execFileSync(process.env.FFMPEG||'ffmpeg',['-nostdin','-v','error','-y',...args],{cwd:folder,windowsHide:true})
run(['-f','lavfi','-i','testsrc2=size=640x360:rate=24:duration=17','-f','lavfi','-i','sine=frequency=360:duration=17','-af','volume=0.001','-c:v','libx264','-pix_fmt','yuv420p','-crf','24','-preset','veryfast','-g','48','-movflags','+faststart','-c:a','aac','-shortest','sample.mp4'])
run(['-i','sample.mp4','-c','copy','-f','hls','-hls_time','2','-hls_list_size','0','-hls_playlist_type','vod','demo.m3u8'])

// Two separate, indexed fMP4 tracks. Use split GOPs to exercise random seeks.
const fragmented=['-f','mp4','-movflags','+dash+global_sidx+empty_moov+default_base_moof']
run(['-f','lavfi','-i','testsrc2=size=1920x1080:rate=24:duration=17','-an','-c:v','libx264','-threads','2','-pix_fmt','yuv420p','-crf','27','-preset','veryfast','-g','48',...fragmented,'dash-v.m4s'])
run(['-f','lavfi','-i','sine=frequency=360:duration=17','-af','volume=0.001','-vn','-c:a','aac','-b:a','96k','-frag_duration','2000000',...fragmented,'dash-a.m4s'])
