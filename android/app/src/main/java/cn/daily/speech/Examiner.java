package cn.daily.speech;

import android.media.*;
import android.util.Base64;
import android.util.Base64OutputStream;
import java.io.*;
import java.net.URL;
import java.nio.*;
import java.nio.charset.StandardCharsets;
import javax.net.ssl.HttpsURLConnection;
import org.json.*;

/** Decodes one private AAC file. No temporary copy or API key is written to disk. */
final class Examiner {
    static final String MODEL="gpt-audio-1.5";
    static final String[] KEYS={"fc","lr","gra","pr"};
    static final String[] TITLES={"流利度与连贯性","词汇资源","语法多样性与准确性","发音"};
    static final class Issue extends Exception {
        Issue(String message){super(message);}
    }
    static final String TOO_SHORT="有效英语语音不足。请在安静的地方重录，尽量完整地说出观点和理由。";
    private static final int RATE=24000;
    static byte[] wav(File file)throws Exception{
        MediaExtractor src=new MediaExtractor();MediaCodec decoder=null;
        try{
            src.setDataSource(file.getPath());MediaFormat format=src.getTrackFormat(0);
            String mime=format.getString(MediaFormat.KEY_MIME);
            if(mime==null||!mime.startsWith("audio/"))throw new IOException();
            src.selectTrack(0);
            decoder=MediaCodec.createDecoderByType(mime);
            decoder.configure(format,null,null,0);decoder.start();
            MediaCodec.BufferInfo info=new MediaCodec.BufferInfo();
            boolean ended=false;
            int rate=format.getInteger(MediaFormat.KEY_SAMPLE_RATE),channels=format.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
            int phase=0,sum=0,frames=0,voiced=0,idle=0;
            ByteBuffer dst=ByteBuffer.allocate(44+RATE*2*124).order(ByteOrder.LITTLE_ENDIAN);
            dst.position(44);
            for(;;){
                if(!ended){
                    int i=decoder.dequeueInputBuffer(10000);
                    if(i>=0){
                        ByteBuffer in=decoder.getInputBuffer(i);in.clear();
                        int size=src.readSampleData(in,0);
                        ended=size<0;
                        decoder.queueInputBuffer(i,0,Math.max(size,0),ended?0:src.getSampleTime(),ended?MediaCodec.BUFFER_FLAG_END_OF_STREAM:0);
                        if(!ended)src.advance();
                    }
                }
                int i=decoder.dequeueOutputBuffer(info,10000);
                if(i==MediaCodec.INFO_OUTPUT_FORMAT_CHANGED){
                    MediaFormat f=decoder.getOutputFormat();
                    rate=f.getInteger(MediaFormat.KEY_SAMPLE_RATE);channels=f.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
                    if(channels<1||channels>2||rate<RATE||
                       (f.containsKey(MediaFormat.KEY_PCM_ENCODING)&&f.getInteger(MediaFormat.KEY_PCM_ENCODING)!=AudioFormat.ENCODING_PCM_16BIT))
                        throw new Issue("该录音编码暂不支持评分，请重新录制。");
                }
                if(i<0){if(++idle>500)throw new IOException();continue;}
                idle=0;
                ByteBuffer raw=decoder.getOutputBuffer(i).order(ByteOrder.LITTLE_ENDIAN);
                raw.limit(info.offset+info.size);raw.position(info.offset);
                while(raw.remaining()>=channels*2){
                    int sample=raw.getShort();
                    if(channels==2)sample=(sample+raw.getShort())/2;
                    sum+=sample;frames++;phase+=RATE;
                    if(phase>=rate){
                        if(dst.remaining()<2)throw new Issue("这段录音超出单题时长限制。");
                        short value=(short)(sum/frames);
                        dst.putShort(value);if(Math.abs((int)value)>100)voiced++;
                        phase-=rate;sum=0;frames=0;
                    }
                }
                decoder.releaseOutputBuffer(i,false);
                if((info.flags&MediaCodec.BUFFER_FLAG_END_OF_STREAM)!=0)break;
            }
            int length=dst.position();int n=length-44;
            if(n<4*RATE*2||voiced<RATE/5)throw new Issue(TOO_SHORT);
            dst.rewind();
            dst.putInt(0x46464952).putInt(n+36).putInt(0x45564157).putInt(0x20746d66).putInt(16);
            dst.putShort((short)1).putShort((short)1).putInt(RATE).putInt(RATE*2).putShort((short)2).putShort((short)16);
            dst.putInt(0x61746164).putInt(n);
            return java.util.Arrays.copyOf(dst.array(),length);
        }finally{if(decoder!=null)decoder.release();src.release();}
    }
    static String send(byte[] wav,String secret,String rubric,String question)throws Exception{
        String token;
        try{token=Generator.open(secret);}catch(Exception e){throw new Issue("无法读取密钥，请在设置中重新保存 OpenAI Key。");}
        HttpsURLConnection conn=(HttpsURLConnection)new URL("https://api.openai.com/v1/chat/completions").openConnection();
        try{
            conn.setInstanceFollowRedirects(false);conn.setConnectTimeout(18000);conn.setReadTimeout(120000);
            conn.setDoOutput(true);conn.setRequestMethod("POST");
            conn.setRequestProperty("Content-Type","application/json");
            conn.setRequestProperty("Authorization","Bearer "+token);
            String head="{\"model\":\""+MODEL+"\",\"modalities\":[\"text\"],\"messages\":[{\"role\":\"system\",\"content\":"+JSONObject.quote(rubric)
                +"},{\"role\":\"user\",\"content\":[{\"type\":\"text\",\"text\":"+JSONObject.quote(question)
                +"},{\"type\":\"input_audio\",\"input_audio\":{\"format\":\"wav\",\"data\":\"";
            byte[] prefix=head.getBytes(StandardCharsets.UTF_8),suffix="\"}}]}]}".getBytes(StandardCharsets.UTF_8);
            conn.setFixedLengthStreamingMode(prefix.length+suffix.length+4*((wav.length+2)/3));
            try(OutputStream out=new BufferedOutputStream(conn.getOutputStream())){
                out.write(prefix);
                try(Base64OutputStream encoder=new Base64OutputStream(out,Base64.NO_CLOSE|Base64.NO_WRAP)){encoder.write(wav);}
                out.write(suffix);
            }
            int code=conn.getResponseCode();
            if(code==401)throw new Issue("OpenAI Key 无效，请在设置中更新后再试。");
            if(code==429)throw new Issue("请求过多或额度不足，请检查 OpenAI 账户。");
            if(code==403||code==404)throw new Issue("当前账户或地区无法使用该音频模型，请检查服务权限。");
            if(code!=200)throw new Issue("评分服务未完成请求（HTTP "+code+"）。录音仍在本机。");
            StringBuilder body=new StringBuilder();
            try(BufferedReader r=new BufferedReader(new InputStreamReader(conn.getInputStream(),"UTF-8"))){
                String line;
                while((line=r.readLine())!=null){body.append(line);if(body.length()>120000)throw new IOException();}
            }
            return new JSONObject(body.toString()).getJSONArray("choices").getJSONObject(0).getJSONObject("message").getString("content");
        }finally{conn.disconnect();}
    }
    static String field(JSONObject o,String k)throws JSONException{
        Object v=o.get(k);
        if(!(v instanceof String)||((String)v).trim().isEmpty()||((String)v).length()>7500)throw new JSONException("bad field");
        return ((String)v).trim();
    }
    static JSONObject validate(String content)throws Exception{
        String s=content.trim().replaceFirst("^\u0060\u0060\u0060(?:json)?","").replaceFirst("\u0060\u0060\u0060$","").trim();
        JSONObject r=new JSONObject(s);
        if("insufficient".equals(r.optString("status")))throw new Issue(TOO_SHORT);
        if(!"ok".equals(r.getString("status")))throw new JSONException("status");
        double sum=0;
        JSONObject clean=new JSONObject();
        for(String k:KEYS){
            JSONObject d=r.getJSONObject(k);
            double v=d.getDouble("band");
            if(!Double.isFinite(v)||v<1||v>9||v*2!=Math.rint(v*2))throw new JSONException("band");
            sum+=v;
            clean.put(k,new JSONObject().put("band",v).put("action",field(d,"action")).put("evidence",field(d,"evidence")));
        }
        for(String k:new String[]{"transcript","original","rewrite","why","drill"})clean.put(k,field(r,k));
        if(field(clean,"transcript").split("\\s+").length<8)throw new Issue(TOO_SHORT);
        if(!Importer.norm(field(clean,"transcript")).contains(Importer.norm(field(clean,"original"))))
            throw new Issue("改写引用与转写不符，无法可靠评分。未保存这份报告。");
        return clean.put("overall",Math.round(sum/2.0)/2.0).put("model",MODEL);
    }
}
