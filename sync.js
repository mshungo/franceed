/* Françeed：ログインと、端末をまたいだ記録の同期（Firebase の Authentication と Firestore）。
   firebase-config.js の apiKey が空なら何もしない。記録はいつもどおり localStorage に置き、
   ログインしているあいだは Firestore の users/{uid} にも同じものを置く。
   2つの記録の合わせ方は app.js の mergeState。合わせた結果は app.js の syncIn で画面に戻す。 */
"use strict";

const Sync=(()=>{
  const SDK="https://www.gstatic.com/firebasejs/10.14.1/";
  const cfg=window.FIREBASE_CONFIG||{};
  const st={ready:!!cfg.apiKey,loaded:false,user:null,busy:false,at:0,err:"",msg:""};
  let auth=null,db=null,timer=null,running=null,again=false;

  const tell=()=>{if(typeof onSync==="function")onSync();};
  function js(src){
    return new Promise((ok,ng)=>{const s=document.createElement("script");s.src=src;s.onload=ok;s.onerror=()=>ng(new Error(src));document.head.appendChild(s);});
  }

  async function boot(){
    if(!st.ready||st.loaded)return;
    try{
      await js(SDK+"firebase-app-compat.js");
      await Promise.all([js(SDK+"firebase-auth-compat.js"),js(SDK+"firebase-firestore-compat.js")]);
      firebase.initializeApp(cfg);
      auth=firebase.auth();auth.languageCode="ja";
      db=firebase.firestore();
      st.loaded=true;
      auth.onAuthStateChanged(u=>{st.user=u?u.email:null;st.err="";tell();if(u)now();});
    }catch(e){
      st.err="ログインのしくみを読み込めませんでした。インターネットにつながっているか確かめてから、ページを読み込み直してください。";
    }
    tell();
  }

  function ref(){return db.collection("users").doc(auth.currentUser.uid);}

  /* 自分で貼った読解の記事：users/{uid}/articles/{記事の番号} に 1 本ずつ置く。
     ログインした本人しか読めず（firestore.rules）、この端末には保存しない（読み込んだ分は画面を閉じれば消える） */
  function arts(){return ref().collection("articles");}
  async function artList(){
    if(!auth||!auth.currentUser)return null;
    const q=await arts().get();
    return q.docs.map(d=>{try{return JSON.parse(d.data().data);}catch(e){return null;}}).filter(Boolean);
  }
  async function artSave(a){
    if(!auth||!auth.currentUser)throw new Error("ログインしていません");
    await arts().doc(a.id).set({data:JSON.stringify(a),at:firebase.firestore.FieldValue.serverTimestamp()});
  }
  async function artDel(id){
    if(!auth||!auth.currentUser)throw new Error("ログインしていません");
    await arts().doc(id).delete();
  }

  /* クラウドの記録を読み、この端末の記録と合わせて、違っていれば書き戻す */
  function now(){
    clearTimeout(timer);timer=null;
    if(!auth||!auth.currentUser)return Promise.resolve();
    if(running){again=true;return running;}
    if(!navigator.onLine){st.err="いまはオフラインです。つながったら記録を合わせます。";tell();return Promise.resolve();}
    st.busy=true;tell();
    running=(async()=>{
      try{
        let merged=null;
        await db.runTransaction(async tx=>{
          const d=await tx.get(ref());
          let remote=null;
          if(d.exists){try{remote=JSON.parse(d.data().data);}catch(e){remote=null;}}
          merged=remote?mergeState(S,remote):JSON.parse(JSON.stringify(S));
          if(!remote||canon(merged)!==canon(remote))
            tx.set(ref(),{data:JSON.stringify(merged),at:firebase.firestore.FieldValue.serverTimestamp()});
        });
        syncIn(merged);
        st.at=Date.now();st.err="";
      }catch(e){
        st.err=e&&e.code==="permission-denied"
          ?"クラウドの記録を読み書きできませんでした。Firestore のルール（firestore.rules）が公開されているか確かめてください。"
          :"記録を合わせられませんでした（"+((e&&(e.code||e.message))||"不明")+"）。しばらくしてからもう一度試してください。";
      }finally{
        st.busy=false;running=null;tell();
        if(again){again=false;later();}
      }
    })();
    return running;
  }
  /* 答えるたびに書くと多すぎるので、少し待ってまとめて送る */
  function later(){
    if(!auth||!auth.currentUser)return;
    clearTimeout(timer);timer=setTimeout(now,2500);
  }

  async function login(id,pw){
    if(!auth)return;
    st.err="";st.msg="";st.busy=true;tell();
    try{await auth.signInWithEmailAndPassword(id.trim(),pw);}
    catch(e){st.err=authMsg(e);}
    st.busy=false;tell();
  }
  async function logout(){
    if(!auth)return;
    try{await now();}catch(e){}
    await auth.signOut();
    st.msg="ログアウトしました。この端末の記録はそのまま残っています。";tell();
  }
  async function forgot(id){
    if(!auth)return;
    st.err="";st.msg="";
    if(!id||!id.trim()){st.err="上の ID の欄にメールアドレスを入れてから押してください。";tell();return;}
    try{await auth.sendPasswordResetEmail(id.trim());st.msg="パスワードを決め直すためのメールを "+id.trim()+" に送りました。";}
    catch(e){st.err=authMsg(e);}
    tell();
  }
  function authMsg(e){
    const c=e&&e.code||"";
    if(/invalid-credential|wrong-password|user-not-found|invalid-login/.test(c))return "ID かパスワードがちがいます。";
    if(/invalid-email/.test(c))return "ID はメールアドレスの形で入れてください。";
    if(/too-many-requests/.test(c))return "何度もまちがえたため、しばらくログインできません。少し時間をおいてください。";
    if(/network-request-failed/.test(c))return "インターネットにつながっていないようです。";
    if(/user-disabled/.test(c))return "この ID は使えなくなっています。";
    if(/api-key|configuration-not-found|operation-not-allowed/.test(c))return "Firebase の設定に問題があります（"+c+"）。firebase-config.js と、メールとパスワードでのログインが有効になっているかを確かめてください。";
    return "ログインできませんでした（"+(c||(e&&e.message)||"不明")+"）。";
  }

  /* 画面に戻ってきたら、ほかの端末で進んだ分を取りに行く。離れるときは待たずに送る */
  document.addEventListener("visibilitychange",()=>{if(!auth||!auth.currentUser)return;if(document.hidden){if(timer)now();}else now();});
  window.addEventListener("online",()=>{if(auth&&auth.currentUser)now();});

  return {st,boot,later,now,login,logout,forgot,artList,artSave,artDel};
})();
