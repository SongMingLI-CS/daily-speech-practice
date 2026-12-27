package cn.daily.speech;

import static cn.daily.speech.Palette.*;

import static cn.daily.speech.MainActivity.*;
import android.app.*;
import android.graphics.Typeface;
import android.view.*;
import android.widget.*;
import java.time.*;
import java.util.*;
import java.io.File;
import org.json.JSONObject;

final class PracticeDays {
    final MainActivity a;
    LocalDate selected=LocalDate.now(),today=LocalDate.now();
    Map<LocalDate,Integer> counts=new HashMap<>();
    Set<LocalDate> marked=new HashSet<>();
    PracticeDays(MainActivity host){
        a=host;
        if(!a.prefs.contains("firstDay"))a.prefs.edit().putString("firstDay",today.toString()).apply();
    }
    LocalDate first(){return LocalDate.parse(a.prefs.getString("firstDay",today.toString()));}
    void refresh(){
        if(!today.equals(LocalDate.now())){today=LocalDate.now();selected=today;}
        counts.clear();marked.clear();
        for(File f:a.files()){
            LocalDate d=a.day(f);counts.put(d,counts.getOrDefault(d,0)+1);
        }
        for(String s:a.prefs.getStringSet("manual",Collections.emptySet()))marked.add(LocalDate.parse(s));
    }
    boolean active(LocalDate d){return counts.containsKey(d)||marked.contains(d);}
    int streak(){
        LocalDate d=today;if(!active(d))d=d.minusDays(1);
        int n=0;while(active(d)&&!d.isBefore(first())){n++;d=d.minusDays(1);}return n;
    }
    String label(){return selected.equals(today)?"今天":selected.getMonthValue()+"月"+selected.getDayOfMonth()+"日";}
    String summary(){return label()+" "+counts.getOrDefault(selected,0)+" 次"+(marked.contains(selected)?" · 已补签":"")+"    连续 "+streak()+" 天";}
    void pick(){
        LocalDate start=first();
        DatePickerDialog dialog=new DatePickerDialog(a,(v,y,m,d)->{
            LocalDate date=LocalDate.of(y,m+1,d);
            a.prefs.edit().putString("firstDay",date.toString()).apply();
            if(selected.isBefore(date))selected=date;
            a.show(4);
        },start.getYear(),start.getMonthValue()-1,start.getDayOfMonth());
        dialog.getDatePicker().setMaxDate(System.currentTimeMillis());dialog.show();
    }
    void toggle(){
        Set<String> days=new HashSet<>(a.prefs.getStringSet("manual",Collections.emptySet()));
        String key=selected.toString();if(!days.remove(key))days.add(key);
        a.prefs.edit().putStringSet("manual",days).apply();a.show(4);
    }
    void calendar(){
        LinearLayout b=a.body;
        a.title("连续打卡 "+streak()+" 天    /    补签计入连续天数","练习日历");
        LinearLayout top=a.box(b,true,0,0);
        a.button(top,"‹",CARD,ACCENT,()->{selected=selected.minusMonths(1);a.show(4);});
        a.button(top,YearMonth.from(selected).toString(),PAPER,INK,()->{selected=today;a.show(4);});
        a.button(top,"›",CARD,ACCENT,()->{selected=selected.plusMonths(1);if(selected.isAfter(today))selected=today;a.show(4);});
        a.gap(b,8);
        LocalDate firstOfMonth=selected.withDayOfMonth(1);int offset=firstOfMonth.getDayOfWeek().getValue()-1;
        for(int i=-7;i<selected.lengthOfMonth()+offset;i+=7){
            LinearLayout r=a.box(b,true,0,0);
            for(int j=0;j<7;j++){
                LocalDate d=firstOfMonth.plusDays(i+j-offset);
                boolean valid=i>=0&&d.getMonth()==selected.getMonth();
                boolean past=d.isBefore(first()),future=d.isAfter(today);
                String mark=counts.containsKey(d)?" •":marked.contains(d)?" 签":"";
                TextView v=a.label(r,i<0?"一二三四五六日".substring(j,j+1):valid?d.getDayOfMonth()+mark:"",13,
                    i<0?MUTED:d.equals(selected)?ON_ACCENT:future?DISABLED:INK,true);
                LinearLayout.LayoutParams l=new LinearLayout.LayoutParams(0,a.dp(39),1);l.setMargins(2,2,2,2);v.setLayoutParams(l);v.setGravity(Gravity.CENTER);
                if(valid&&!future){
                    v.setBackground(a.bg(d.equals(selected)?ACCENT:counts.containsKey(d)?SOFT:marked.contains(d)?MARK:CARD,10));
                    v.setOnClickListener(w->{selected=d;a.show(4);});
                }
            }
        }
        a.gap(b,10);a.label(b,"• 有录音     签 手动补签     点月份回今天",13,MUTED,false);
        a.gap(b,14);a.label(b,selected+"    ·    练习 "+counts.getOrDefault(selected,0)+" 次",18,INK,true);
        a.gap(b,9);LinearLayout row=a.box(b,true,0,0);
        if(selected.isBefore(first())){
            a.button(row,"将这天设为起始日",ACCENT,ON_ACCENT,()->{a.prefs.edit().putString("firstDay",selected.toString()).apply();a.show(4);});
        }else{
            if(marked.contains(selected)||(!counts.containsKey(selected)&&selected.isBefore(today)))
                a.button(row,marked.contains(selected)?"撤销补签":"补签这一天",CARD,ACCENT,this::toggle);
            a.button(row,"去练习",ACCENT,ON_ACCENT,()->{a.reading=false;a.show(0);});
            a.button(row,"AI 加练",SOFT,ACCENT,()->{a.reading=false;a.coach.importsOnly=false;a.show(1);});
        }
        a.gap(b,10);a.button(b,"起始日  "+first()+"   ·   修改",CARD,ACCENT,this::pick);
        a.gap(b,8);a.label(b,"补签不会生成录音。练习归入所选日期，重启或跨天后回到今天。",13,MUTED,false);
        for(JSONObject item:a.coach.bank)if(selected.toString().equals(item.optString("assigned"))){
            a.gap(b,8);a.button(b,"P"+item.optInt("part")+"   "+item.optString("title"),CARD,INK,()->{a.coach.select(item);a.reading=false;a.show(0);});
        }
    }
}
