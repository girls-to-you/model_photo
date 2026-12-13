import{mountLayout}from"../layout.js";mountLayout("","");import("../auth.js").then(a=>a.bindForm("f",d=>a.resetPassword(d.email),"If this email is registered, a reset link has been sent."))
