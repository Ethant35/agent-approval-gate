# Author: Ethan. Offline fixture setup and read-back for the actual native app.
from pathlib import Path
import json,urllib.request,sys,datetime,hashlib
root=Path('/private/tmp/aag-221-native-foreground-20261029');workspace=root/'workspace'
profile=next((root/'appdata/workspaces').glob('*/profile.json')).parent
state=profile/'state';url='http://127.0.0.1:'+sys.argv[2]
def api(route,body=None,agent=False):
 token=(state/('agent.token' if agent else 'human.token')).read_text().strip()
 req=urllib.request.Request(url+'/v1'+route,data=None if body is None else json.dumps(body).encode(),headers={'Authorization':'Bearer '+token,'Content-Type':'application/json','X-AAG-Intent':'agent' if agent else 'human'})
 with urllib.request.urlopen(req,timeout=5) as res:return json.load(res)
def action(id,path,content):
 return {'id':id,'agentId':'agent','sessionId':'native-offline','category':'filesystem','operation':'write','parameters':{'path':str(path),'content':content},'resourceScope':str(path),'timestamp':datetime.datetime.now(datetime.timezone.utc).isoformat().replace('+00:00','Z'),'requestedPermissions':['filesystem:write'],'expectedResultFormat':'json'}
mode=sys.argv[1]
if mode=='seed':
 for id,name,content in [('native-long','approval-long-path-'*10+'end.txt','Native long path approved.\n'),('native-deny','deny-me.txt','Must not be written.\n')]:
  p=workspace/name
  print(id,api('/requests',action(id,p,content),True)['state'])
elif mode=='read':
 p=api('/policy');req=api('/requests')
 normal=Path.home()/'Library/Application Support/Agent Approval Gate/workspaces'/hashlib.sha256(str(workspace).encode()).hexdigest()
 print(json.dumps({'policy':p,'requests':[{'id':r['action']['id'],'state':r['state']} for r in req],'normalProfileExists':normal.exists(),'connection':api('/desktop/connection')},indent=2))
elif mode=='preview-check':
 p=api('/policy'); print(json.dumps({'revision':p['revision'],'blocked':p['policy']['filesystem']['deny'],'sampleExists':(workspace/'blocked.txt').exists()}))
elif mode=='result':
 approved=workspace/('approval-long-path-'*10+'end.txt')
 assert approved.read_text()=='Native long path approved.\n';assert not (workspace/'deny-me.txt').exists()
 assert api('/requests/native-long')['state']=='COMPLETED';assert api('/requests/native-deny')['state']=='DENIED'
 print('Exact approved file bytes and denied-file absence verified.')
