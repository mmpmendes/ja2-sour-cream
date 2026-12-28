static class NativeContextCapsuleQa
{
    static void Check(bool yes){if(!yes)throw new InvalidDataException("Capsule test failed");}
    public static void Run()
    {
        string root=Path.Combine(Path.GetTempPath(),"sc13-capsule-test-"+Guid.NewGuid().ToString("N"));Directory.CreateDirectory(root);
        try
        {
            var bytes=new byte[718];ulong h=14695981039346656037UL;for(int i=0;i<732;i++)h=unchecked(h*1099511628211UL);string digest=h.ToString("x");
            // 716 profile bytes plus 2 zero values, each expanded to 8 bytes.
            string Write(long serial,int grid,string extra="")
            {
                string d=Path.Combine(root,$"checkpoint-{serial}.capsule");Directory.CreateDirectory(d);
                var rows=new List<string>{$"sector-capsule-1 {serial} 13 2 0 100","S 1 1 1","T 0 0","F 0 1 1 map-0.bin","B 1","L 1 718 profile-1.bin",$"M 1 1 {grid} 0 2 0 100 100 0 100 100 0 20"};
                rows.AddRange(Enumerable.Range(0,200).Select(i=>$"P {i} {(i==1?"owned-local":"other")} {digest}"));if(extra.Length>0)rows.Add(extra);
                File.WriteAllBytes(Path.Combine(d,"map-0.bin"),[1]);File.WriteAllBytes(Path.Combine(d,"profile-1.bin"),bytes);File.WriteAllLines(Path.Combine(d,"manifest"),rows);return d;
            }
            void Refuse(Action a){try{a();}catch(InvalidDataException){return;}throw new InvalidDataException("Malformed capsule accepted");}
            var a=Write(1,1000);var b=Write(2,1001);var c=Write(3,1001,"E other 2");var d=Write(4,1001,"P 1 owned-local 1");
            var before=CoopNativeContextCapsule.ReadLoaded(root,1,"13:2:0",100);var after=CoopNativeContextCapsule.ReadLoaded(root,2,"13:2:0",100);
            Check(CoopNativeContextCapsule.ValidateLocalWalk(before,after,new Dictionary<int,int>{{1,1}},1,1001).Length==0);
            Refuse(()=>CoopNativeContextCapsule.ValidateLocalWalk(before,after,new Dictionary<int,int>{{1,2}},1,1001));
            Refuse(()=>CoopNativeContextCapsule.ValidateLocalWalk(before,CoopNativeContextCapsule.ReadLoaded(root,3,"13:2:0",100),new Dictionary<int,int>{{1,1}},1,1001));
            Refuse(()=>CoopNativeContextCapsule.ReadLoaded(root,4,"13:2:0",100));Refuse(()=>CoopNativeContextCapsule.ReadLoaded(root,1,"13:3:0",100));
            File.Delete(Path.Combine(a,"map-0.bin"));File.CreateSymbolicLink(Path.Combine(a,"map-0.bin"),Path.Combine(b,"map-0.bin"));Refuse(()=>CoopNativeContextCapsule.ReadLoaded(root,1,"13:2:0",100));
            File.WriteAllBytes(Path.Combine(b,"profile-1.bin"),new byte[717]);Refuse(()=>CoopNativeContextCapsule.ReadLoaded(root,2,"13:2:0",100));
            Console.WriteLine("PASS generic private capsule parser: actual owner, local movement, global event, duplicate profile, sector scope, symlink and invalid profile size.");
        }
        finally{Directory.Delete(root,true);}
    }
}
