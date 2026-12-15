import { beforeEach,afterEach,describe,it,expect,vi } from 'vitest'
import { GitHubApi, encodeBytes, decodeBytes, type VerifiedRepository } from '../src/lib/githubApi'
const repo:VerifiedRepository = {id:2,owner:'alice',name:'private',defaultBranch:'main',userId:1,userLogin:'alice'}
const json = (data:unknown,status=200) => new Response(JSON.stringify(data),{status})
const fetchMock = vi.fn()
const user = {id:1,login:'alice'}
const remote = {id:2,name:'private',owner:user,private:true,permissions:{push:true},default_branch:'main'}
beforeEach(()=>{fetchMock.mockReset();vi.stubGlobal('fetch',fetchMock)})
afterEach(()=>vi.unstubAllGlobals())
describe('GitHub direct API security',()=>{
 it.each([401,403,404,409,429])('sanitizes HTTP %i errors',async status=>{
   fetchMock.mockResolvedValue(json({message:'secret-token'},status))
   await expect(new GitHubApi('secret-token').request('/user')).rejects.toMatchObject({status})
   await expect(new GitHubApi('secret-token').request('/user')).rejects.not.toThrow('secret-token')
 })
 it('rejects foreign URLs before fetch and forbids redirects',async()=>{
   const api = new GitHubApi('secret')
   await expect(api.request('https://evil.test/download')).rejects.toThrow()
   await expect(api.request('//evil.test/download')).rejects.toThrow()
   expect(fetchMock).not.toHaveBeenCalled()
   fetchMock.mockResolvedValue(json(user));await api.request('/user')
   expect(fetchMock.mock.calls[0][0]).toBe('https://api.github.com/user')
   expect(fetchMock.mock.calls[0][1].redirect).toBe('error')
 })
 it.each([{private:false},{owner:{id:5,login:'other'}},{permissions:{push:false}}])('requires private own writable repository %o',async change=>{
   fetchMock.mockResolvedValueOnce(json(user)).mockResolvedValueOnce(json({...remote,...change}))
   await expect(new GitHubApi('secret').validateRepository('alice','private')).rejects.toMatchObject({status:403})
 })
 it('accepts push without admin and blocks changed account',async()=>{
   fetchMock.mockResolvedValueOnce(json(user)).mockResolvedValueOnce(json(remote))
   expect(await new GitHubApi('secret').validateRepository('alice','private')).toEqual(repo)
   fetchMock.mockResolvedValueOnce(json({id:3,login:'alice'})).mockResolvedValueOnce(json({...remote,owner:{id:3,login:'alice'}}))
   await expect(new GitHubApi('secret').listDocuments(repo)).rejects.toMatchObject({status:403})
 })
 it('keeps non-ASCII progress intact and uses SHA for writes',async()=>{
   const content = {text:'Tiếng Việt 日本語 📚'}
   fetchMock.mockResolvedValueOnce(json({type:'file',sha:'old',encoding:'base64',content:encodeBytes(new TextEncoder().encode(JSON.stringify(content)))}))
   expect(await new GitHubApi('secret').readProgress(repo)).toEqual({sha:'old',content})
   fetchMock.mockResolvedValueOnce(json({content:{sha:'new'}}))
   await new GitHubApi('secret').writeProgress(repo,content,'old')
   const body=JSON.parse(fetchMock.mock.calls[1][1].body)
   expect(body.sha).toBe('old'); expect(JSON.parse(new TextDecoder().decode(decodeBytes(body.content)))).toEqual(content)
 })
 it('large progress uses immutable GitHub blob raw endpoint, never download_url',async()=>{
   fetchMock.mockResolvedValueOnce(json({type:'file',sha:'abc',encoding:'none',download_url:'https://evil.test'})).mockResolvedValueOnce(new Response('{"ok":true}'))
   expect(await new GitHubApi('secret').readProgress(repo)).toEqual({sha:'abc',content:{ok:true}})
   expect(fetchMock.mock.calls[1][0]).toBe('https://api.github.com/repos/alice/private/git/blobs/abc')
 })
 it('network errors do not leak their raw message',async()=>{
   fetchMock.mockRejectedValue(new Error('secret URL'))
   await expect(new GitHubApi('secret').request('/user')).rejects.not.toThrow('secret URL')
 })
 it('cancelled upload does not call GitHub',async()=>{
   const c=new AbortController(); c.abort()
   await expect(new GitHubApi('secret').uploadDocument(repo,new File(['%PDF-1.7'],'test.pdf'),{signal:c.signal})).rejects.toMatchObject({name:'AbortError'})
   expect(fetchMock).not.toHaveBeenCalled()
 })
 it('PDF uses safe unique path, Git objects and non-forced update',async()=>{
   for(const item of [user,remote,{object:{sha:'head'}},{tree:{sha:'tree'}},{sha:'blob'},{sha:'newtree'},{sha:'commit'},{object:{sha:'commit'}}])fetchMock.mockResolvedValueOnce(json(item))
   const stages:string[]=[]
   const result=await new GitHubApi('secret').uploadDocument(repo,new File(['%PDF-1.7\nhello'],'../../bí mật.pdf'),{onProgress:s=>stages.push(s)})
   expect(result.path).toMatch(/^az-english\/documents\/[\w-]+-_.*bí mật.pdf$/)
   expect(result.path.split('/')).toHaveLength(3)
   const requests=fetchMock.mock.calls
   expect(requests.every(([url])=>String(url).startsWith('https://api.github.com/'))).toBe(true)
   expect(JSON.parse(requests.at(-1)![1].body)).toEqual({sha:'commit',force:false})
   expect(stages.at(-1)).toBe('Hoàn tất')
 })
 it('cancel during blob creation never updates the branch',async()=>{
   const c=new AbortController()
   for(const item of [user,remote,{object:{sha:'head'}},{tree:{sha:'tree'}}])fetchMock.mockResolvedValueOnce(json(item))
   await expect(new GitHubApi('secret').uploadDocument(repo,new File(['%PDF-1.7'],'test.pdf'),{signal:c.signal,onProgress:s=>{if(s==='Tải PDF lên GitHub')c.abort()}})).rejects.toMatchObject({name:'AbortError'})
   expect(fetchMock.mock.calls.some(([,o])=>o.method==='PATCH')).toBe(false)
 })
 it('lists only own private writable repos across installations and prioritizes az-english-data',async()=>{
   const dataRepo = {id:9,name:'az-english-data',owner:user,private:true,permissions:{push:true},default_branch:'main'}
   const publicRepo = {id:3,name:'public-notes',owner:user,private:false,permissions:{push:true},default_branch:'main'}
   const foreignRepo = {id:4,name:'org-private',owner:{id:99,login:'org'},private:true,permissions:{push:true},default_branch:'main'}
   const readOnlyRepo = {id:5,name:'readonly-private',owner:user,private:true,permissions:{push:false},default_branch:'main'}
   fetchMock
     .mockResolvedValueOnce(json(user))
     .mockResolvedValueOnce(json({installations:[{id:101},{id:102}]}))
     .mockResolvedValueOnce(json({repositories:[remote,publicRepo,foreignRepo,readOnlyRepo]}))
     .mockResolvedValueOnce(json({repositories:[dataRepo,remote]}))
   const res = await new GitHubApi('secret').listAccessibleRepositories()
   expect(res.viewer).toEqual(user)
   expect(res.repositories.map(r=>r.name)).toEqual(['az-english-data','private'])
 })
 it('still returns viewer login when installations list is empty or unavailable',async()=>{
   fetchMock.mockResolvedValueOnce(json(user)).mockResolvedValueOnce(json({message:'forbidden'},403))
   const res = await new GitHubApi('secret').listAccessibleRepositories()
   expect(res).toEqual({viewer:user,repositories:[]})
 })
})
