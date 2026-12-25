const io=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting){e.target.classList.add('in');io.unobserve(e.target)}}),{threshold:.12});
document.querySelectorAll('.reveal').forEach(el=>io.observe(el));
const b=document.getElementById('play');
if(b)b.addEventListener('click',()=>{const f=document.createElement('iframe');f.src='https://www.youtube-nocookie.com/embed/ZE4_eUsuA_U?autoplay=1&rel=0';f.title='FlowTest QA demo video';f.allow='autoplay; encrypted-media; picture-in-picture';f.allowFullscreen=true;b.replaceWith(f)});
const links=[...document.querySelectorAll('nav .links a')];
const so=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting)links.forEach(a=>a.classList.toggle('on',a.getAttribute('href')==='#'+e.target.id))}),{rootMargin:'-45% 0px -50% 0px'});
links.filter(a=>a.getAttribute('href')[0]==='#').forEach(a=>{const t=document.querySelector(a.getAttribute('href'));if(t)so.observe(t)});
(function(){const cs=[...document.querySelectorAll('#stack .stk')];if(!cs.length)return;
const rm=matchMedia('(prefers-reduced-motion: reduce)');
const sio=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting){e.target.classList.add('seen');sio.unobserve(e.target)}}),{threshold:.35});
cs.forEach(e=>sio.observe(e.firstElementChild));
function tick(){if(rm.matches)return;cs.forEach((el,i)=>{const nx=cs[i+1],c=el.firstElementChild;if(!nx)return;
const top=parseFloat(getComputedStyle(el).top),nt=nx.getBoundingClientRect().top,r=Math.min(1,Math.max(0,1-(nt-(top+26))/(innerHeight*.5)));
c.style.transform='scale('+(1-r*.06)+')';c.style.setProperty('--dim',(r*.5).toFixed(3))})}
addEventListener('scroll',tick,{passive:true});addEventListener('resize',tick);tick()})();

const gal=document.getElementById('gal');
if(gal){const bs=[...gal.querySelectorAll('[role=tab]')],ps=[...gal.querySelectorAll('.gp')],cs2=[...gal.querySelectorAll('.gc')];
const show=i=>{bs.forEach((b,j)=>b.setAttribute('aria-selected',j===i));ps.forEach((p,j)=>p.classList.toggle('on',j===i));cs2.forEach((p,j)=>p.classList.toggle('on',j===i));ps[i].querySelectorAll('img').forEach(im=>{im.loading='eager'})};
gal.classList.add('js');show(0);
bs.forEach((b,i)=>b.addEventListener('click',()=>show(i)));
gal.querySelector('.gtabs').addEventListener('keydown',e=>{const i=bs.findIndex(b=>b.getAttribute('aria-selected')==='true');const n=e.key==='ArrowRight'?(i+1)%bs.length:e.key==='ArrowLeft'?(i+bs.length-1)%bs.length:-1;if(n>=0){e.preventDefault();show(n);bs[n].focus()}})}
document.querySelectorAll('.copy').forEach(b=>b.addEventListener('click',async()=>{const txt=b.parentElement.querySelector('.pr').textContent;try{await navigator.clipboard.writeText(txt);b.textContent='Copied'}catch(e){b.textContent='Select the text and copy'}setTimeout(()=>{b.textContent='Copy request'},2000)}));
