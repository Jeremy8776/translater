# Echo delay: how long after channel 3 (the app's own playback, ReferenceTrack) the same sound reaches
# the microphones (channels 0 and 2) of a 4-channel replay recording. Prints one line per stretch of
# playback, with the GCC-PHAT peak (sharp, trusts phase only) and plain normalised correlation.
# Only stretches where nobody else speaks are clean: use a -Reactive face trial and skip PC lines.
# Usage: python scripts/echo-delay.py .local/recordings/session-...-video-stereo.wav  (needs numpy)
import sys, numpy as np
raw=open(sys.argv[1],'rb').read()[44:]
x=np.frombuffer(raw,dtype='<i2').reshape(-1,4).astype(np.float64)/32768
fs=16000; ref=x[:,3]
# Active stretches of the reference, merged if closer than 0.3 s.
frame=320; e=np.array([np.sqrt(np.mean(ref[i:i+frame]**2)) for i in range(0,len(ref)-frame,frame)])
act=e>1e-3; segs=[]; i=0
while i<len(act):
    if act[i]:
        j=i
        while j<len(act) and (act[j] or act[j:j+15].any()): j+=1
        segs.append((i*frame,j*frame)); i=j
    else: i+=1
maxlag=int(0.6*fs)
def gcc(a,b):
    n=1<<int(np.ceil(np.log2(len(a)+len(b))))
    A=np.fft.rfft(a,n); B=np.fft.rfft(b,n); R=A*np.conj(B); R/=np.abs(R)+1e-12
    c=np.fft.irfft(R,n); return np.concatenate([c[-maxlag:],c[:maxlag+1]])
def ncc(a,b):
    n=1<<int(np.ceil(np.log2(len(a)+len(b))))
    c=np.fft.irfft(np.fft.rfft(a,n)*np.conj(np.fft.rfft(b,n)),n)
    c=np.concatenate([c[-maxlag:],c[:maxlag+1]]); return c/(np.linalg.norm(a)*np.linalg.norm(b)+1e-12)
lags=np.arange(-maxlag,maxlag+1)
for s,t in segs:
    if t-s<fs*0.5: continue
    r=ref[s:t]; row=[f"{s/fs:6.1f}-{t/fs:5.1f}s"]
    for ch,name in ((0,'micA'),(2,'micB')):
        m=x[s:t+maxlag,ch][:len(r)+maxlag]
        rr=np.concatenate([r,np.zeros(maxlag)])
        g=gcc(m,rr); n=ncc(m,rr)
        k=np.argmax(g); kn=np.argmax(np.abs(n))
        row.append(f"{name}: phat {lags[k]/fs*1000:6.1f} ms ({g[k]:.2f})  ncc {lags[kn]/fs*1000:6.1f} ms ({n[kn]:+.2f})")
    print("  ".join(row))
