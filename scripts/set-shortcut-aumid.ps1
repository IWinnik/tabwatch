# Sets AppUserModelID = "TabWatch" on the TabWatch shortcuts (Desktop + Start menu)
# so Windows associates the pinned icon with the running window (app.setAppUserModelId('TabWatch')).
param([string]$AppId = 'TabWatch')

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

[ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IPropertyStore {
  int GetCount(out uint c);
  int GetAt(uint i, out PropertyKey k);
  int GetValue(ref PropertyKey k, [Out] PropVariant v);
  int SetValue(ref PropertyKey k, [In] PropVariant v);
  int Commit();
}
[StructLayout(LayoutKind.Sequential, Pack = 4)]
public struct PropertyKey { public Guid fmtid; public uint pid; }
[StructLayout(LayoutKind.Explicit)]
public class PropVariant {
  [FieldOffset(0)] public ushort vt;
  [FieldOffset(8)] public IntPtr p;
  public PropVariant(string s) { vt = 31; p = Marshal.StringToCoTaskMemUni(s); }
}
[ComImport, Guid("0000010b-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IPersistFile {
  int GetClassID(out Guid g); [PreserveSig] int IsDirty();
  void Load([MarshalAs(UnmanagedType.LPWStr)] string f, uint m);
  void Save([MarshalAs(UnmanagedType.LPWStr)] string f, bool r);
  void SaveCompleted([MarshalAs(UnmanagedType.LPWStr)] string f);
  void GetCurFile([MarshalAs(UnmanagedType.LPWStr)] out string f);
}
[ComImport, Guid("00021401-0000-0000-C000-000000000046")] class CShellLink {}

public static class Aumid {
  public static void Set(string lnk, string id) {
    object link = new CShellLink();
    ((IPersistFile)link).Load(lnk, 2);
    var store = (IPropertyStore)link;
    var key = new PropertyKey { fmtid = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), pid = 5 };
    store.SetValue(ref key, new PropVariant(id));
    store.Commit();
    ((IPersistFile)link).Save(lnk, true);
  }
}
'@

$links = @(
  (Join-Path ([Environment]::GetFolderPath('Desktop')) 'TabWatch.lnk'),
  (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\TabWatch.lnk')
)
foreach ($l in $links) {
  if (Test-Path $l) { [Aumid]::Set($l, $AppId); "OK  $l" } else { "missing $l" }
}
