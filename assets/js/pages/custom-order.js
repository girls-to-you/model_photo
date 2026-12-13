import{mountLayout}from"../layout.js";import{api}from"../api.js";mountLayout("custom-order.html","");
const $=id=>document.getElementById(id),q=new URLSearchParams(location.search);let orderId=q.get("order");
const step=n=>{["s1","s2","s3"].forEach((s,i)=>$(s).className=i+1===n?"on":"");$("pay").hidden=n!==1;$("brief").hidden=n!==2;$("done").hidden=n!==3;};
const finish=t=>{$("done").textContent=t;step(3)};
async function load(){ // reopening the page later restores the right step
  if(!orderId)return;
  try{const o=await api("/api/custom-orders/"+encodeURIComponent(orderId));
    if(o.payment_status!=="PAID")return;
    o.brief_submitted?finish("Your brief is in. Status: "+o.fulfillment_status+". Finished photos appear in your account."):step(2);
  }catch(e){$("paymsg").textContent=e.message;$("paymsg").className="msg err";}
}
$("paybtn").onclick=async e=>{e.target.disabled=true;const m=$("paymsg");m.className="msg";m.textContent="Checking your balance…";
  try{const o=await api("/api/custom-orders/create",{method:"POST"}); // server takes $25 atomically
    orderId=o.id;history.replaceState(null,"","?order="+orderId);step(2);
  }catch(err){if(err.code==="auth"){location.href="login.html";return}
    m.textContent=err.code==="insufficient_balance"?"Not enough balance. Top up to at least $25 and try again.":err.message;m.className="msg err";e.target.disabled=false;}};
$("brief").onsubmit=async e=>{e.preventDefault();const m=e.target.querySelector("[data-msg]");m.className="msg";m.textContent="";
  try{await api(`/api/custom-orders/${encodeURIComponent(orderId)}/brief`,{method:"POST",body:Object.fromEntries(new FormData(e.target))});finish("Thank you! Your brief was sent. Delivery within 48 hours.")}
  catch(err){m.textContent=err.message;m.className="msg err"}};
load();
