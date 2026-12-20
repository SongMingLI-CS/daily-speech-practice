using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

namespace ProjectMeter {
    public sealed class Board {
        public int version { get; set; }
        public string title { get; set; }
        public List<Project> projects { get; set; }
        public List<Project> upcoming { get; set; }
    }
    public sealed class Project {
        public string id { get; set; }
        public string name { get; set; }
        public string scope { get; set; }
        public string note { get; set; }
        public string folder { get; set; }
        public string accent { get; set; }
        public List<Check> checks { get; set; }
        public int Count { get { return checks.Count(i => i.Result == "done"); } }
        public int Percent { get { return Count == checks.Count ? 100 : (100 * Count / checks.Count); } }
        public string State {
            get {
                if (checks.Any(i=>i.Result=="failed")) return "failed";
                if (checks.Any(i=>i.Result=="missing")) return "missing";
                if (checks.Any(i=>i.Result=="running")) return "running";
                return Count == checks.Count ? "done" : "pending";
            }
        }
        public string Next {
            get {
                var task=checks.FirstOrDefault(i=>i.Result==State);
                return State=="done" || (State=="pending" && Count==0) ? note : task.title;
            }
        }
    }
    public sealed class FileProof {
        public string file { get; set; }
        public string sha256 { get; set; }
    }
    public sealed class Check {
        public List<FileProof> files { get; set; }
        public string id { get; set; }
        public string title { get; set; }
        public string status { get; set; }
        public string file { get; set; }
        public string sha256 { get; set; }
        public string log { get; set; }
        public string begin { get; set; }
        public string finish { get; set; }
        public string fail { get; set; }
        public string evidence { get; set; }
        public string Result;
        public string Reason;
    }
    public sealed class Reader {
        readonly string dir;
        readonly string outputs;
        readonly string logs;
        static readonly string[] states = { "pending", "running", "failed", "done" };
        static readonly string[] allowed = { ".md", ".html", ".apk", ".zip", ".png", ".txt", ".json" };
        readonly Dictionary<string,Cache> cache=new Dictionary<string,Cache>(StringComparer.OrdinalIgnoreCase);
        sealed class Cache { public long stamp; public long length; public string value; }
        public Reader(string root) {
            dir = Path.GetFullPath(root);
            outputs = Directory.GetParent(dir).FullName;
            logs = Path.Combine(Directory.GetParent(outputs).FullName,"work","dev");
        }
        public static string Digest(byte[] data) {
            using (var sha=SHA256.Create()) return BitConverter.ToString(sha.ComputeHash(data)).Replace("-","").ToLowerInvariant();
        }
        public static string SafePath(string root,string rel) {
            if (String.IsNullOrWhiteSpace(rel) || rel.Length>220 || Path.IsPathRooted(rel)) throw new FormatException();
            string path=root;
            foreach(string part in rel.Split('/','\\')) {
                if(part.Length==0 || part.StartsWith(".") || part.Trim()!=part || part.EndsWith(".") ||
                   part.IndexOfAny(Path.GetInvalidFileNameChars())>=0 ||
                   Regex.IsMatch(part,@"^(con|prn|aux|nul|com\d|lpt\d)(\.|$)",RegexOptions.IgnoreCase)) throw new FormatException();
                path=Path.Combine(path,part);
                if((Directory.Exists(path)||File.Exists(path)) && (File.GetAttributes(path)&FileAttributes.ReparsePoint)!=0) throw new FormatException();
            }
            return path;
        }
        public string Folder(Project p) { return SafePath(outputs,p.folder); }
        static void Validate(string value,int length) {
            if (String.IsNullOrWhiteSpace(value) || value.Length>length || value.Any(Char.IsControl)) throw new FormatException();
        }
        static void ValidId(string id, HashSet<string> unique) {
            if (id==null || !Regex.IsMatch(id,@"\A[a-z0-9][a-z0-9_-]{0,47}\z") || !unique.Add(id)) throw new FormatException();
        }
        public static string ReadText(string path,int limit) {
            using (var f=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.ReadWrite|FileShare.Delete)) {
                if(f.Length>limit) throw new IOException();
                using(var reader=new StreamReader(f,new UTF8Encoding(false,true),true)) {
                    var chars=new char[(int)f.Length+1];
                    int n=reader.ReadBlock(chars,0,chars.Length);
                    if(n>limit) throw new IOException();
                    return new String(chars,0,n);
                }
            }
        }
        string Inspect(string path,bool text) {
            var file=new FileInfo(path);
            if (!file.Exists) { cache.Remove(path); return null; }
            Cache entry;
            if(cache.TryGetValue(path,out entry) && entry.stamp==file.LastWriteTimeUtc.Ticks && entry.length==file.Length) return entry.value;
            if (file.Length>64*1024*1024L) throw new IOException();
            string data;
            if(text) data=ReadText(path,262144);
            else using(var f=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.Read|FileShare.Delete))
                 using(var sha=SHA256.Create()) data=BitConverter.ToString(sha.ComputeHash(f)).Replace("-","").ToLowerInvariant();
            if(cache.Count>=512) cache.Clear();
            cache[path]=new Cache{stamp=file.LastWriteTimeUtc.Ticks,length=file.Length,value=data};
            return data;
        }
        static bool HasLine(string[] lines,string text) {
            return !String.IsNullOrWhiteSpace(text) && lines.Contains(text,StringComparer.Ordinal);
        }
        void EvaluateFiles(Check check) {
            var proofs=check.files ?? new List<FileProof>{new FileProof{file=check.file,sha256=check.sha256}};
            if(proofs.Count<1 || proofs.Count>16 || (check.files!=null && check.sha256!=null)) throw new FormatException();
            var paths=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach(var proof in proofs) {
                if(proof==null || String.IsNullOrWhiteSpace(proof.file) ||
                   !allowed.Contains(Path.GetExtension(proof.file).ToLowerInvariant()) ||
                   !Regex.IsMatch(proof.sha256??"",@"\A[0-9a-fA-F]{64}\z") ||
                   !paths.Add(SafePath(outputs,proof.file))) throw new FormatException();
            }
            foreach(var proof in proofs) {
                string value=Inspect(SafePath(outputs,proof.file),false);
                if(!String.Equals(value,proof.sha256,StringComparison.OrdinalIgnoreCase)) {
                    check.Result=value==null?"missing":"failed";
                    check.Reason=(value==null?"缺少交付文件 · ":"文件已变化，需复核 · ")+proof.file;
                    return;
                }
            }
            check.Result="done";
            check.Reason=proofs.Count==1?"文件校验通过 · "+Path.GetFileName(proofs[0].file):proofs.Count+" 个文件全部校验通过";
        }
        void Evaluate(Check check) {
            int inputs=(check.files!=null?1:0)+(check.file!=null?1:0)+(check.log!=null?1:0)+(check.status!=null?1:0);
            if (inputs!=1) throw new FormatException();
            if (check.evidence!=null) Validate(check.evidence,160);
            check.Reason=check.evidence;
            if(check.file!=null || check.files!=null) {
                EvaluateFiles(check);
            } else if(check.log!=null) {
                if(!Regex.IsMatch(check.log,@"\Arun-[a-z0-9-]{1,50}\.log\z")) throw new FormatException();
                Validate(check.finish,160);
                if(check.begin!=null) Validate(check.begin,160);
                if(check.fail!=null) Validate(check.fail,160);
                string data=Inspect(SafePath(logs,check.log),true);
                string[] lines=(data??"").Split(new[]{'\r','\n'},StringSplitOptions.RemoveEmptyEntries).Select(v=>v.Trim()).ToArray();
                bool began=HasLine(lines,check.begin);
                bool failed=HasLine(lines,check.fail);
                check.Result=data==null?"missing":failed?"failed":HasLine(lines,check.finish)?"done":began?"running":"pending";
                if(check.Result=="running" && File.GetLastWriteTimeUtc(SafePath(logs,check.log))<DateTime.UtcNow.AddMinutes(-20)) {
                    check.Result="missing";check.Reason="超过 20 分钟没有新的运行记录";
                } else if(data==null) check.Reason="运行记录不可用";
                else if(check.Reason==null) check.Reason="来自本机验收记录 · "+check.log;
            } else {
                if(!states.Contains(check.status)) throw new FormatException();
                if(check.status=="done") Validate(check.evidence,160);
                check.Result=check.status;
                if(check.Reason==null) check.Reason="按项目清单登记";
            }
        }
        public Board Load(bool force) {
            if(force) cache.Clear();
            var js=new JavaScriptSerializer{MaxJsonLength=262144,RecursionLimit=12};
            var input=ReadText(SafePath(dir,"进度清单.json"),262144);
            if(input.IndexOf("\"__type\"",StringComparison.OrdinalIgnoreCase)>=0) throw new FormatException();
            var board=js.Deserialize<Board>(input);
            if(board==null||board.version!=1||board.projects==null||board.projects.Count<1||board.projects.Count>20) throw new FormatException();
            if (board.title!=null) Validate(board.title,36);
            if (board.upcoming==null) board.upcoming=new List<Project>();
            if (board.upcoming.Count>20) throw new FormatException();
            var ids=new HashSet<string>();
            foreach(var project in board.projects.Concat(board.upcoming)) {
                ValidId(project.id,ids);Validate(project.name,48);Validate(project.scope,40);Validate(project.note,120);
                Folder(project);
                if(project.checks==null||project.checks.Count<1||project.checks.Count>100) throw new FormatException();
                var seen=new HashSet<string>();
                foreach(var task in project.checks) {
                    ValidId(task.id,seen);Validate(task.title,70);
                    try {Evaluate(task);}
                    catch(IOException) {task.Result="missing";task.Reason="证据暂不可读";}
                    catch(UnauthorizedAccessException) {task.Result="missing";task.Reason="没有读取证据的权限";}
                }
            }
            return board;
        }
        public static string Signature(Board board) {
            var s=new StringBuilder();
            s.AppendLine(board.title);
            s.AppendLine(board.projects.Count.ToString(CultureInfo.InvariantCulture));
            foreach(var p in board.projects.Concat(board.upcoming)) {
                s.AppendLine(p.id).AppendLine(p.name).AppendLine(p.scope).AppendLine(p.note).AppendLine(p.accent).AppendLine(p.folder);
                foreach(var task in p.checks) s.AppendLine(task.id).AppendLine(task.title).AppendLine(task.Result).AppendLine(task.Reason);
            }
            return Digest(Encoding.UTF8.GetBytes(s.ToString()));
        }
    }
}
