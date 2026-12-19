[CmdletBinding()]
param([string]$BuildConfiguration='Release',[ValidateSet('active','pending_approval')][string]$ExpectedState='active')
$ErrorActionPreference='Stop'
foreach($name in @('SHEETMIND_CLOUD_TEST_URL','SHEETMIND_CLOUD_TEST_ANON','SHEETMIND_CLOUD_TEST_EMAIL','SHEETMIND_CLOUD_TEST_PASSWORD')){
 if(![Environment]::GetEnvironmentVariable($name)){throw "Missing test input $name"}
}
$root=Split-Path -Parent $PSScriptRoot
$bin=Join-Path $root "src\SheetMind.WpsAddIn\bin\$BuildConfiguration\net48"
foreach($name in @('Newtonsoft.Json','SheetMind.Core')){[void][Reflection.Assembly]::LoadFrom((Join-Path $bin "$name.dll"))}
Add-Type -AssemblyName System.Net.Http
[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12
$cache=Join-Path ([IO.Path]::GetTempPath()) ('sheetmind-cloud-account-'+[Guid]::NewGuid().ToString('N')+'.json')
$http=[Net.Http.HttpClient]::new();$http.Timeout=[TimeSpan]::FromSeconds(30)
$account=$null
try{
 $constructor=[SheetMind.Core.AccountService].GetConstructors([Reflection.BindingFlags]'Instance,NonPublic') | Select-Object -First 1
 $arguments=New-Object object[] 6
 $arguments[0]=$http.PSObject.BaseObject
 $arguments[1]=[string]$env:SHEETMIND_CLOUD_TEST_URL
 $arguments[2]=[string]$env:SHEETMIND_CLOUD_TEST_ANON
 $arguments[3]=[string]$cache
 $arguments[4]=$null
 $arguments[5]=$null
 $account=$constructor.Invoke($arguments)
 if(!$account.Configured){throw 'Cloud test configuration was rejected'}
 $status=$account.LoginAsync($env:SHEETMIND_CLOUD_TEST_EMAIL,$env:SHEETMIND_CLOUD_TEST_PASSWORD).GetAwaiter().GetResult()
 if($ExpectedState -eq 'active'){if(!$status.Active -or !$account.CanUseCurrent){throw 'Live plugin login returned an inactive account'}}
 elseif($status.Active -or $account.CanUseCurrent -or $status.Reason -ne 'pending_approval'){throw 'Pending account was incorrectly authorized'}
 $encrypted=[IO.File]::ReadAllText($cache)
 if($encrypted.Contains($env:SHEETMIND_CLOUD_TEST_PASSWORD) -or $encrypted.Contains('access_token')){throw 'Session cache contains unencrypted account data'}
 $refreshed=$account.RefreshAsync().GetAwaiter().GetResult()
 if($ExpectedState -eq 'active'){if(!$refreshed.Active -or !$account.CanUseCurrent){throw 'Live plugin token refresh failed'}}
 elseif($refreshed.Active -or $account.CanUseCurrent -or $refreshed.Reason -ne 'pending_approval'){throw 'Pending account refresh incorrectly authorized access'}
 $account.LogoutAsync().GetAwaiter().GetResult()
 if([IO.File]::Exists($cache) -or $account.Current){throw 'Plugin logout did not clear its isolated session'}
 Write-Output "PASS $ExpectedState live .NET 4.8 plugin login, embedded RSA public key, signed entitlement, DPAPI session, token rotation and logout"
}finally{
 if($account){$account.LogoutAsync().GetAwaiter().GetResult()}
 $http.Dispose()
 if([IO.File]::Exists($cache)){[IO.File]::Delete($cache)}
}
