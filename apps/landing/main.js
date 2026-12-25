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
