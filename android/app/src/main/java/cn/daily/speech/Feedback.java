package cn.daily.speech;

import static cn.daily.speech.Palette.*;

import static cn.daily.speech.MainActivity.*;
import android.app.*;
import android.content.*;
import android.os.*;
import android.graphics.*;
import android.view.*;
import android.widget.*;
import java.util.*;
import java.io.*;
import java.lang.ref.WeakReference;
import org.json.*;

final class Feedback {
    final MainActivity a;
    String viewing;
    private static volatile String running;
    private static WeakReference<Feedback> visible=new WeakReference<>(null);
    private static final Map<String,String> errors=new HashMap<>();
    Feedback(MainActivity host){a=host;visible=new WeakReference<>(this);}
    boolean pending(String k){return k.equals(running);}
    JSONObject read(String k){
        try{return new JSONObject(a.prefs.getString("score:"+k,""));}catch(Exception e){return null;}
    }
    static String band(double value){return String.format(Locale.US,"%.1f",value);}
    void keyBox(){
        LinearLayout b=a.body;
        a.label(b,"语音评分  ·  OpenAI",18,INK,true);
        a.gap(b,6);a.label(b,"只在你确认后发送本次录音和题目。按 API 用量计费，和下方的出题密钥分开。",14,MUTED,false);
        a.gap(b,10);
        EditText key=a.input(a.prefs.contains("audio_key")?"已保存，输入新密钥可替换":"输入 OpenAI API Key",true);
        key.setImeOptions(android.view.inputmethod.EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING);
        a.gap(b,9);
        LinearLayout r=a.box(b,true,0,0);
        a.button(r,"保存评分密钥",ACCENT,ON_ACCENT,()->{
            String s=key.getText().toString().trim();
            if(!s.matches("sk-[a-zA-Z0-9._-]{16,}")){a.note("请检查 OpenAI API Key 格式");return;}
            if(a.prefs.contains("key"))try{
                if(Generator.open(a.prefs.getString("key","")).equals(s)){a.note("请使用单独的 OpenAI 密钥");return;}
            }catch(Exception ignored){}
            try{
                a.prefs.edit().putString("audio_key",Generator.seal(s)).apply();key.setText("");
                a.note("评分密钥已保存");a.show(a.files().length==0?3:2);
            }catch(Exception ex){a.note("加密失败，请重新设置");}
        });
        a.button(r,"清除",CARD,RED,()->{a.prefs.edit().remove("audio_key").apply();a.show(3);});
        a.gap(b,24);
    }
    void action(LinearLayout card,File f,JSONObject item){
        String k=a.id(f);
        JSONObject score=read(k);
        a.gap(card,10);
        if(score!=null){
            a.button(card,"查看评分报告     "+band(score.optDouble("overall"))+" / 9    ›",ACCENT,ON_ACCENT,()->{
                viewing=k;a.show(5);
            });
        }else if(pending(k)){
            a.button(card,"正在分析录音…",SOFT,ACCENT,()->{});
            ProgressBar p=new ProgressBar(a,null,android.R.attr.progressBarStyleHorizontal);
            p.setIndeterminate(true);card.addView(p,-1,a.dp(5));
        }else{
            if(errors.containsKey(k)){a.label(card,errors.get(k),14,RED,false);a.gap(card,8);}
            a.button(card,"AI 语音评分   ›",ACCENT,ON_ACCENT,()->request(f,item));
        }
    }
    void request(File f,JSONObject item){
        if(running!=null){a.note("请等待当前评分完成");return;}
        String k=a.id(f);
        if(a.prefs.getLong(k+"ms",0)<4000){a.note("这段录音不足 4 秒，请重新完整作答。");return;}
        if(!a.prefs.contains("audio_key")){
            new AlertDialog.Builder(a).setTitle("设置语音评分")
                .setMessage("请先在设置中填写个人 OpenAI API Key。DeepSeek 继续用于生成练习。")
                .setNegativeButton("取消",null).setPositiveButton("去设置",(d,w)->a.show(3)).show();return;
        }
        new AlertDialog.Builder(a).setTitle("为这次回答评分？")
            .setMessage("将这段 "+a.clock(a.prefs.getLong(k+"ms",0))+" 的录音和题目发送至 OpenAI（"+Examiner.MODEL+"），产生 API 费用。录音中的个人信息也会随之发送。\n\n报告仅供单题练习参考，保存在手机上。")
            .setPositiveButton("发送并评分",(d,w)->start(f,item)).setNegativeButton("取消",null).show();
    }
    void start(File f,JSONObject q){
        if(running!=null||!f.isFile())return;
        String k=a.id(f);running=k;errors.remove(k);
        String task="Part "+q.optInt("part")+": "+q.optString("title")+"\n"+q.optString("cue");
        String token=a.prefs.getString("audio_key","");
        a.show(2);
        new Thread(()->{
            String error=null;
            try{
                byte[] wave=Examiner.wav(f);
                String content=Examiner.send(wave,token,a.read("rubric.txt"),task);
                JSONObject report=Examiner.validate(content);
                if(!a.prefs.edit().putString("score:"+k,report.toString()).commit())error="保存失败，请检查设备空间。";
            }catch(Examiner.Issue e){error=e.getMessage();}
            catch(JSONException e){error="报告缺项或格式不正确，本次没有生成分数。";}
            catch(java.net.SocketTimeoutException e){error="请求超时。服务方可能已计费，请稍后检查。";}
            catch(Exception e){error="未能完成评分，请检查录音、网络和服务可用性。";}
            final String message=error;
            a.handler.post(()->{
                running=null;
                if(message!=null)errors.put(k,message);
                Feedback ui=visible.get();
                if(ui==null||ui.a.isDestroyed())return;
                if(ui.a.page==2){
                    if(message==null){ui.viewing=k;ui.a.show(5);}else ui.a.show(2);
                }else ui.a.note(message==null?"评分已保存，在记录里查看":"评分未完成，请在记录中查看");
            });
        },"speech-review").start();
    }
    void render(){
        LinearLayout b=a.body;
        JSONObject report=read(viewing);
        if(report==null){a.label(b,"未找到报告",18,INK,true);return;}
        String question=a.prefs.getString(viewing+"q","");
        File audio=new File(a.getFilesDir(),viewing+".m4a");
        LinearLayout head=a.box(b,true,0,0);
        a.button(head,"‹  练习记录",PAPER,ACCENT,()->a.show(2));
        TextView play=a.button(head,"回听  "+a.clock(a.prefs.getLong(viewing+"ms",0)),CARD,ACCENT,()->{});
        play.setOnClickListener(v->a.play(audio,play));
        a.gap(b,13);a.label(b,question,21,INK,true);a.gap(b,14);
        LinearLayout hero=a.box(b,false,CARD,18);
        a.label(hero,"单题估分     /     四项等权",13,MUTED,true);
        LinearLayout score=a.box(hero,true,0,0);
        TextView big=a.label(score,band(report.optDouble("overall")),44,ACCENT,true);
        big.setLayoutParams(new LinearLayout.LayoutParams(-2,-2));
        TextView unit=a.label(score,"  / 9",17,MUTED,true);
        unit.setLayoutParams(new LinearLayout.LayoutParams(-2,-2));
        String change=previous(question,report.optDouble("overall"));
        if(!change.isEmpty())a.label(hero,change,14,ACCENT,true);
        a.gap(hero,8);

        for(int i=0;i<4;i++){
            double value=report.optJSONObject(Examiner.KEYS[i]).optDouble("band");

            LinearLayout row=a.box(hero,true,0,0);
            TextView name=a.label(row,Examiner.TITLES[i],14,INK,false);
            name.setLayoutParams(new LinearLayout.LayoutParams(0,-2,1));
            TextView num=a.label(row,band(value),15,INK,true);num.setLayoutParams(new LinearLayout.LayoutParams(-2,-2));
            a.gap(hero,4);
            LinearLayout track=a.box(hero,true,EDGE,0);
            View fill=new View(a);fill.setBackground(a.bg(ACCENT,3));
            track.setWeightSum(9f);track.addView(fill,new LinearLayout.LayoutParams(0,a.dp(5),(float)value));
            if(i<3)a.gap(hero,10);
        }
        a.gap(b,10);a.label(b,"AI 练习反馈，非正式雅思成绩。四项均分取最近的 0.5 分，短回答的估计可能不稳定。",13,MUTED,false);
        a.gap(b,14);LinearLayout plan=a.box(b,false,SOFT,16);
        a.label(plan,"下一次，先练这一点",16,INK,true);a.gap(plan,6);
        a.label(plan,report.optString("drill"),16,INK,false);
        a.gap(b,12);
        for(JSONObject j:a.coach.bank)if(question.equals(j.optString("title"))){
            a.button(b,"重新作答",ACCENT,ON_ACCENT,()->{a.coach.select(j);a.reading=false;a.show(0);});break;
        }
        a.gap(b,22);a.label(b,"逐项建议",21,INK,true);
        for(int i=0;i<4;i++){
            JSONObject d=report.optJSONObject(Examiner.KEYS[i]);
            a.gap(b,10);LinearLayout card=a.box(b,false,CARD,16);
            a.label(card,Examiner.TITLES[i]+"     "+band(d.optDouble("band")),17,INK,true);
            a.gap(card,6);a.label(card,d.optString("evidence"),15,MUTED,false);
            a.gap(card,9);a.label(card,d.optString("action"),16,ACCENT,true);
        }
        a.gap(b,20);a.label(b,"换个说法",21,INK,true);a.gap(b,10);
        LinearLayout rewrite=a.box(b,false,CARD,16);
        a.label(rewrite,"你的原句",13,MUTED,true);a.gap(rewrite,4);
        a.label(rewrite,report.optString("original"),17,INK,false);
        a.gap(rewrite,14);a.label(rewrite,"建议表达",13,ACCENT,true);a.gap(rewrite,4);
        a.label(rewrite,report.optString("rewrite"),17,ACCENT,true);
        a.gap(rewrite,10);a.label(rewrite,report.optString("why"),15,MUTED,false);
        a.gap(b,20);a.label(b,"录音转写",21,INK,true);a.gap(b,8);
        a.label(b,report.optString("transcript"),16,INK,false).setTextIsSelectable(true);
        a.gap(b,10);a.label(b,"转写可能有误，请以回听为准。",13,MUTED,false);
        a.gap(b,16);a.button(b,"删除评分报告",CARD,RED,()->new AlertDialog.Builder(a)
            .setMessage("仅删除本机报告和转写，保留录音。再次评分会重新计费。")
            .setNegativeButton("取消",null).setPositiveButton("删除",(d,w)->{
                a.prefs.edit().remove("score:"+viewing).apply();a.show(2);
            }).show());
    }
    String previous(String question,double value){
        for(File file:a.files()){
            String k=a.id(file);
            if(k.compareTo(viewing)>=0||!question.equals(a.prefs.getString(k+"q","")))continue;
            JSONObject prev=read(k);
            if(prev!=null){
                double delta=value-prev.optDouble("overall");
                return "同题上次 "+band(value-delta)+"    "+(delta==0?"与上次持平":delta>0?"提高 "+band(delta):"下降 "+band(-delta));
            }
        }
        return "";
    }
}
