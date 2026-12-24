# 造一份大数据：N 个对话、共约 MB 兆，大小悬殊（最大的约占四分之一）。全是假内容
import json,os,sys,random
D,N,MB=sys.argv[1],int(sys.argv[2]),float(sys.argv[3]); random.seed(1)
os.makedirs(D+'/sessions',exist_ok=True)
w=[1/(i+1)**1.05 for i in range(N)]; k=MB*1e6/sum(w); S=[]
for i in range(N):
    sid='s%04d'%i; ms=[]; size=0; j=0
    while size<w[i]*k or j<2:
        u={'role':'user','text':f'第{j}个问题 编号{i}-{j}','ts':1700000000000+j}
        a={'role':'assistant','ts':1700000000000+j,'doneAt':1700000001000+j,'blocks':[{'type':'text','text':f'回答{i}-{j} '+'这是一段普通的回答文字。'*8},{'type':'tool','id':f't{i}-{j}','name':'Bash','status':'ok','input':{'command':'echo '+'x'*random.randint(100,2000)},'preview':os.urandom(random.randint(200,6000)).hex()}]}
        ms+=[u,a]; size+=len(json.dumps([u,a],ensure_ascii=False).encode()); j+=1
    if i==3: ms[-1]['blocks'][1]['status']='running'
    if i==5: ms[0]['text']='独一无二的暗号葡萄'
    json.dump(ms,open(f'{D}/sessions/{sid}.json','w'),ensure_ascii=False,separators=(',',':'))
    S.append({'id':sid,'title':f'对话{i}','serverId':'t1','model':'claude-opus-5-6','createdAt':1,'updatedAt':1700000000000-i,'started':False})
json.dump({'servers':[{'id':'t1','name':'本机','mode':'local','host':'','user':'','workdir':'~/workspace'}],'currentServer':'t1','groups':[],'settings':{'mode':'local','workdir':'~/workspace','autoUpdate':False,'quick':{'mode':'off'}},'ui':{'tourDone':True},'sessions':S},open(D+'/data.json','w'),ensure_ascii=False)
