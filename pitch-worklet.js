// Stereo granular delay pitch shifter: two overlapping interpolated read heads.
// Rate is handled independently by the HTML media element with preservesPitch.
class TuVozPitch extends AudioWorkletProcessor {
 static get parameterDescriptors(){return [{name:'semitones',defaultValue:0,minValue:-12,maxValue:12,automationRate:'k-rate'}]}
 constructor(){super();this.size=1<<Math.ceil(Math.log2(sampleRate*.30));this.mask=this.size-1;this.buffers=[];this.pos=0;this.phase=.25;this.mix=0;this.smoothed=1}
 process(inputs,outputs,params){
  const input=inputs[0],out=outputs[0];if(!out||!out.length)return true;
  const target=Math.pow(2,(params.semitones[0]||0)/12),window=sampleRate*.095,min=sampleRate*.008;
  const desired=Math.abs(target-1)<.0001?0:1;
  for(let c=0;c<out.length;c++)if(!this.buffers[c])this.buffers[c]=new Float32Array(this.size);
  for(let i=0;i<out[0].length;i++){
   this.smoothed+=(target-this.smoothed)*.003;this.mix+=(desired-this.mix)*.003;
   this.phase=(this.phase+(1-this.smoothed)/window+1)%1;
   const a=this.phase,b=(a+.5)%1,w=.5-.5*Math.cos(2*Math.PI*a);
   const ra=this.pos-min-a*window,rb=this.pos-min-b*window;
   const ia=Math.floor(ra),ib=Math.floor(rb),fa=ra-ia,fb=rb-ib;
   for(let c=0;c<out.length;c++){
    const ring=this.buffers[c],src=input[c]||input[0],x=src?src[i]||0:0;ring[this.pos]=x;
    const va=ring[ia&this.mask]*(1-fa)+ring[(ia+1)&this.mask]*fa;
    const vb=ring[ib&this.mask]*(1-fb)+ring[(ib+1)&this.mask]*fb;
    out[c][i]=x*(1-this.mix)+(va*w+vb*(1-w))*this.mix;
   }
   this.pos=(this.pos+1)&this.mask;
  }
  return true;
 }
}
registerProcessor('tu-voz-pitch',TuVozPitch);
