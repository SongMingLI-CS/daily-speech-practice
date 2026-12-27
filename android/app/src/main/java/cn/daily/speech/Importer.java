package cn.daily.speech;

import android.app.*;
import android.widget.*;
import android.content.*;
import android.net.Uri;
import java.io.*;
import java.util.*;
import org.json.*;

final class Importer {
    final Coach c;
    final MainActivity a;
    Importer(Coach coach){c=coach;a=coach.a;}
    void menu(){
        new AlertDialog.Builder(a).setTitle("导入雅思题库")
            .setItems(new String[]{"从手机选择 TXT / TSV / JSON","粘贴题目"},(d,i)->{
                if(i==0){
                    Intent pick=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
                    try{a.startActivityForResult(pick,45);}catch(Exception e){a.note("请使用粘贴导入");}
                }else{
                    EditText t=new EditText(a);t.setMinLines(6);t.setMaxLines(12);t.setGravity(48);t.setTextSize(15);
                    t.setHint("Part 1\nDo you like cooking?\nPart 2\nDescribe a meal you enjoyed.\n- where you were\n- what you ate\nPart 3\nWhy do eating habits change?");
                    new AlertDialog.Builder(a).setTitle("按 Part 分组，每行一题").setView(t)
                        .setPositiveButton("预览", (dialog,w)->preview(t.getText().toString())).setNegativeButton("取消",null).show();
                }
            }).show();
    }
    void file(Uri uri){
        new Thread(()->{
            try(InputStream in=a.getContentResolver().openInputStream(uri)){
                ByteArrayOutputStream bytes=new ByteArrayOutputStream();byte[] buf=new byte[8192];
                int n;while((n=in.read(buf))!=-1){if(bytes.size()+n>2000000)throw new IOException();bytes.write(buf,0,n);}
                String content=bytes.toString("UTF-8");
                a.runOnUiThread(()->{if(!a.isDestroyed())preview(content);});
            }catch(Exception e){a.runOnUiThread(()->a.note("文件无法读取，请选择 2 MB 内的 UTF-8 题库")); }
        }).start();
    }
    static String norm(String s){return s.toLowerCase(Locale.ROOT).replace('’','\'').replaceAll("[^a-z0-9\\p{L}]","");}
    static JSONArray parse(String raw)throws Exception{
        String text=raw.replace("\ufeff","").trim();
        if(text.contains("\ufffd")||text.indexOf(0)>=0)throw new IOException();
        if(text.startsWith("["))return new JSONArray(text);
        if(text.startsWith("{"))return new JSONObject(text).getJSONArray("questions");
        JSONArray arr=new JSONArray();int section=0;JSONObject last=null;
        for(String s:text.split("\\r?\\n")){
            String line=s.trim();if(line.isEmpty()||line.startsWith("#"))continue;
            if(line.matches("(?i)part\\s*[123][:：]?")){
                section=Integer.parseInt(line.replaceAll("[^123]",""));last=null;continue;
            }
            if(line.matches("[-•*].*")&&section==2&&last!=null){
                last.put("cue",(last.optString("cue")+"\n"+line.substring(1).trim()).trim());continue;
            }
            String[] row=line.split("[|\\t]",-1);
            if(row[0].equalsIgnoreCase("part"))continue;
            int part=section;String title=line;
            if(row.length>1){
                if(row.length>5)throw new IOException();
                part=Integer.parseInt(row[0].trim().replaceFirst("(?i)^part\\s*",""));title=row[1].trim();
            }
            if(part<1||part>3||title.isEmpty())throw new IOException();
            last=new JSONObject().put("part",part).put("title",title);
            if(row.length>=3)last.put("cue",row[2].replace('~','\n'));
            if(row.length>=4)last.put("text",row[3]);
            if(row.length>=5)last.put("tip",row[4]);
            arr.put(last);
        }
        return arr;
    }
    void preview(String raw){
        try{
            JSONArray arr=parse(raw);
            if(arr.length()==0||arr.length()>1000)throw new IOException();
            HashSet<String> seen=new HashSet<>();
            for(JSONObject item:c.bank)seen.add(item.optInt("part")+norm(item.optString("title")));
            ArrayList<JSONObject> add=new ArrayList<>();int[] totals=new int[4];String preview="";
            for(int i=0;i<arr.length();i++){
                JSONObject item=arr.getJSONObject(i);
                int p=Integer.parseInt(item.getString("part").replaceFirst("(?i)^part\\s*",""));
                String title=item.optString("title",item.optString("question","")).trim();
                String cue=item.optJSONArray("cue")==null?item.optString("cue"):item.getJSONArray("cue").join("\n").replace("\"","");
                String ans=item.optString("text",item.optString("answer",""));
                if(p<1||p>3||norm(title).length()<3||title.length()>500||cue.length()>1600||ans.length()>6000||item.optString("tip").length()>1500)throw new IOException();
                if(!seen.add(p+norm(title)))continue;
                totals[p]++;
                if(add.size()<3)preview+="\n\nP"+p+"   "+title;
                add.add(new JSONObject().put("title",title).put("part",p).put("imported",true)
                    .put("cue",cue.trim().replace("\n","\n• ")).put("text",ans).put("tip",item.optString("tip")));
            }
            AlertDialog.Builder dialog=new AlertDialog.Builder(a).setTitle("新增 "+add.size()+" 题")
                .setMessage("Part 1   "+totals[1]+"     Part 2   "+totals[2]+"     Part 3   "+totals[3]+"\n跳过重复 "+(arr.length()-add.size())+" 题。保留已有题目和录音。"+preview)
                .setNegativeButton("取消",null);
            if(!add.isEmpty())dialog.setPositiveButton("确认导入",(d,w)->{
                try{
                    synchronized(MainActivity.class){
                        JSONArray all=new JSONArray(a.prefs.getString("ielts","[]"));
                        for(JSONObject j:add)all.put(j);
                        if(!a.prefs.edit().putString("ielts",all.toString()).commit())throw new IOException();
                    }
                    c.bank.addAll(add);c.select(add.get(0));c.importsOnly=true;a.show(1);a.note("新增 "+add.size()+" 题");
                }catch(Exception e){a.note("保存失败，请检查剩余空间");}
            });
            dialog.show();
        }catch(Exception e){new AlertDialog.Builder(a).setTitle("未导入任何题目").setMessage("请使用 UTF-8 文本或 JSON，单次最多 1000 题。文本示例\n\nPart 1\nDo you like music?\nPart 2\nDescribe a song you like.\n- when you heard it\nPart 3\nWhy does music matter?").setPositiveButton("知道了",null).show();}
    }
}
