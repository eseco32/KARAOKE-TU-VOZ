const video=document.querySelector('#mirror'),notice=document.querySelector('#notice');
window.connectStage=stream=>{video.srcObject=stream; video.play().then(()=>notice.hidden=true).catch(()=>{notice.textContent='Tocá Pantalla completa para iniciar.'})};
document.querySelector('#full').onclick=async()=>{try{await video.play();if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen()}catch{}};
document.addEventListener('fullscreenchange',()=>{document.querySelector('#full').textContent=document.fullscreenElement?'Salir de pantalla completa':'⛶ Pantalla completa'});
