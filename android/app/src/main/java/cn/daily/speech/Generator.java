package cn.daily.speech;

import android.security.keystore.*;
import android.util.Base64;
import java.io.*;
import java.net.URL;
import java.security.KeyStore;
import java.nio.charset.StandardCharsets;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import javax.net.ssl.HttpsURLConnection;
import org.json.*;
import java.util.ArrayList;

final class Generator {
    private static final String ALIAS="daily-speech-key";
    static SecretKey key() throws Exception {
        KeyStore store=KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if(store.containsAlias(ALIAS)) return (SecretKey)store.getKey(ALIAS,null);
        KeyGenerator g=KeyGenerator.getInstance("AES","AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder(ALIAS,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes("GCM").setEncryptionPaddings("NoPadding").build());
        return g.generateKey();
    }
    static String seal(String plain) throws Exception {
        Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE,key());
        return Base64.encodeToString(c.getIV(),2)+"."+Base64.encodeToString(c.doFinal(plain.getBytes("UTF-8")),2);
    }
    static String open(String value) throws Exception {
        String[] parts=value.split("[.]");
        Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE,key(),new GCMParameterSpec(128,Base64.decode(parts[0],2)));
        return new String(c.doFinal(Base64.decode(parts[1],2)),"UTF-8");
    }
    static ArrayList<JSONObject> create(String sealed,String topic,int language,int part,int amount) throws Exception {
        String token=open(sealed);
        String task="写一篇自然具体、有场景和细节的原创朗读稿。只输出 JSON，title 是短标题，text 是可直接朗读的正文，tip 是一句具体的中文停顿或重音建议。";
        if(part>0)task="你是雅思口语教练。只返回JSON，title为英文问题，text为自然口语化的英文示范回答，tip为中文思路和两个英文搭配，用具体细节，难度目标6.5–7，不声称官方题或预估分。"
            +(part==1?"Part 1 个人经历，回答35–55词。":part==2?"Part 2 描述类题卡。cue字段为四条英文提示，以换行分隔。回答180–220词，叙述具体场景和感受。":"Part 3 抽象讨论，用理由、例子和限定条件，回答70–100词。");
        if(amount>1)task+=" 请生成"+amount+"道不同的题，最终只返回一个JSON对象，questions字段为数组，数组每个元素均为上述完整对象。";
        JSONObject body=new JSONObject().put("model","deepseek-flash").put("max_tokens",800*amount)
            .put("thinking",new JSONObject().put("type","disabled"))
            .put("response_format",new JSONObject().put("type","json_object"))
            .put("messages",new JSONArray()
                .put(new JSONObject().put("role","system").put("content",task))
                .put(new JSONObject().put("role","user").put("content",(part>0?"IELTS Speaking":language==0?"中文约120字":"英文约90词")+"。主题："+topic)));
        HttpsURLConnection conn=(HttpsURLConnection)new URL("https://api.deepseek.com/v1/chat/completions").openConnection();
        try {
            conn.setConnectTimeout(12000); conn.setReadTimeout(50000*amount);
            conn.setInstanceFollowRedirects(false); conn.setRequestMethod("POST"); conn.setDoOutput(true);
            conn.setRequestProperty("Authorization","Bearer "+token);
            conn.setRequestProperty("Content-Type","application/json");
            byte[] bytes=body.toString().getBytes(StandardCharsets.UTF_8);
            conn.setFixedLengthStreamingMode(bytes.length);
            try(OutputStream out=conn.getOutputStream()){out.write(bytes);}
            int code=conn.getResponseCode();
            if(code!=200)throw new IOException("HTTP "+code);
            StringBuilder result=new StringBuilder();
            try(BufferedReader r=new BufferedReader(new InputStreamReader(conn.getInputStream(),"UTF-8"))){
                String line; while((line=r.readLine())!=null)result.append(line);
            }
            String reply=new JSONObject(result.toString()).getJSONArray("choices").getJSONObject(0)
                .getJSONObject("message").getString("content");
            if(reply.contains(token))throw new JSONException("invalid");
            JSONObject root=new JSONObject(reply);
            JSONArray all=amount==1?new JSONArray().put(root):root.getJSONArray("questions");
            if(all.length()!=amount)throw new JSONException("incomplete");
            ArrayList<JSONObject> results=new ArrayList<>();
            for(int i=0;i<amount;i++){
            JSONObject item=all.getJSONObject(i);
            for(String k:new String[]{"title","text","tip"})
                if(!(item.get(k) instanceof String)||item.getString(k).trim().isEmpty())throw new JSONException("invalid");
            if(part==2)item.put("cue",item.getString("cue").replace("\n","\n• "));
            item.remove("set");item.remove("imported");results.add(item.put("lang",language).put("part",part));
            }
            return results;
        } finally {conn.disconnect();}
    }
}
