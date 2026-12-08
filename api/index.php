<?php
declare(strict_types=1);
require __DIR__ . '/../app/bootstrap.php';

$action = $_GET['action'] ?? '';
$method = $_SERVER['REQUEST_METHOD'];
try {
    if ($action === 'csrf' && $method === 'GET') {
        if (empty($_SESSION['csrf'])) $_SESSION['csrf'] = bin2hex(random_bytes(32));
        json_response(['csrf' => $_SESSION['csrf']]);
    }
    if ($action === 'register') {
        require_post(); require_csrf();
        $b = request_json(); $name = trim((string)($b['name'] ?? '')); $email = strtolower(trim((string)($b['email'] ?? ''))); $password = (string)($b['password'] ?? '');
        if ($name === '' || strlen($name) > 100 || !filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($email) > 254 || strlen($password) < 10) json_response(['error' => 'Invalid name or email, or password is shorter than 10 characters'], 422);
        $q = $pdo->prepare('INSERT INTO users(nama,email,password_hash) VALUES(?,?,?)');
        try { $q->execute([$name,$email,password_hash($password,PASSWORD_DEFAULT)]); }
        catch (PDOException $e) { if ($e->getCode() === '23000') json_response(['error'=>'Email is already registered'],409); throw $e; }
        json_response(['ok'=>true,'user'=>['name'=>$name,'email'=>$email]],201);
    }
    if ($action === 'login') {
        require_post(); require_csrf(); $b=request_json(); $email=strtolower(trim((string)($b['email']??''))); $pass=(string)($b['password']??'');
        $q=$pdo->prepare('SELECT id_user,nama,email,password_hash FROM users WHERE email=?'); $q->execute([$email]); $u=$q->fetch();
        if (!$u || !password_verify($pass,$u['password_hash'])) json_response(['error'=>'Incorrect email or password'],401);
        if (($b['client_type']??'')==='app') { $token=issue_api_token((int)$u['id_user'],(string)($b['client_name']??'app')); json_response(['ok'=>true,'token'=>$token,'user'=>['name'=>$u['nama'],'email'=>$u['email']]]); }
        session_regenerate_id(true); $_SESSION['id_user']=(int)$u['id_user']; $_SESSION['user_name']=$u['nama']; $_SESSION['user_email']=$u['email']; $_SESSION['csrf']=bin2hex(random_bytes(32));
        json_response(['ok'=>true,'user'=>['name'=>$u['nama'],'email'=>$u['email']],'csrf'=>$_SESSION['csrf']]);
    }
    if ($action === 'logout') { require_post(); require_csrf(); if ($token=bearer_token()) { $q=$pdo->prepare('UPDATE user_sessions SET revoked_at=UTC_TIMESTAMP() WHERE token_hash=?'); $q->execute([hash('sha256',$token,true)]); } $_SESSION=[]; session_destroy(); json_response(['ok'=>true]); }
    if ($action === 'me') {
        $id=require_user(); $q=$pdo->prepare('SELECT nama,email FROM users WHERE id_user=?'); $q->execute([$id]); $user=$q->fetch(); json_response(['user'=>['name'=>$user['nama'],'email'=>$user['email']],'csrf'=>$_SESSION['csrf']??'']);
    }
    $uid=require_user();
    if ($action === 'settings' && $method === 'GET') { $q=$pdo->prepare('SELECT important_days,timezone FROM user_settings WHERE id_user=?'); $q->execute([$uid]); json_response(['settings'=>$q->fetch()]); }
    if ($action === 'settings' && $method === 'PUT') {
        require_csrf(); $b=request_json(); $days=filter_var($b['important_days']??null,FILTER_VALIDATE_INT);
        if ($days===false || $days<0 || $days>(int)$app['important_days_max']) json_response(['error'=>'Limit must be between 0 and '.$app['important_days_max'].' days'],422);
        $q=$pdo->prepare('UPDATE user_settings SET important_days=? WHERE id_user=?'); $q->execute([$days,$uid]); json_response(['ok'=>true]);
    }
    if ($action === 'categories' && $method === 'GET') { $q=$pdo->prepare('SELECT id_category,name,is_default FROM categories WHERE id_user=? ORDER BY is_default DESC,name'); $q->execute([$uid]); json_response(['categories'=>$q->fetchAll()]); }
    if ($action === 'categories' && $method === 'POST') {
        require_csrf(); $b=request_json(); $name=trim((string)($b['name']??'')); if ($name===''||strlen($name)>50||mb_strtolower($name)==='umum') json_response(['error'=>'Invalid category name'],422);
        $q=$pdo->prepare('INSERT INTO categories(id_user,name) VALUES(?,?)'); $q->execute([$uid,$name]); json_response(['ok'=>true,'id_category'=>(int)$pdo->lastInsertId()],201);
    }
    if ($action === 'categories' && ($method === 'PATCH'||$method==='DELETE')) {
        require_csrf(); $b=request_json(); $id=(int)($b['id_category']??$_GET['id']??0);
        $q=$pdo->prepare('SELECT is_default FROM categories WHERE id_category=? AND id_user=?'); $q->execute([$id,$uid]); $cat=$q->fetch(); if(!$cat) json_response(['error'=>'Category not found'],404); if($cat['is_default']) json_response(['error'=>'The default General category cannot be changed or deleted'],422);
        if($method==='PATCH'){ $name=trim((string)($b['name']??'')); if($name===''||strlen($name)>50) json_response(['error'=>'Invalid category name'],422); $q=$pdo->prepare('UPDATE categories SET name=? WHERE id_category=? AND id_user=?'); $q->execute([$name,$id,$uid]); json_response(['ok'=>true]); }
        $default=$pdo->prepare('SELECT id_category FROM categories WHERE id_user=? AND is_default=1'); $default->execute([$uid]); $defaultId=(int)$default->fetchColumn();
        $pdo->beginTransaction(); $pdo->prepare('UPDATE reminders SET id_category=? WHERE id_user=? AND id_category=?')->execute([$defaultId,$uid,$id]); $pdo->prepare('DELETE FROM categories WHERE id_user=? AND id_category=?')->execute([$uid,$id]); $pdo->commit(); json_response(['ok'=>true]);
    }
    if ($action === 'reminders' && $method === 'GET') {
        $q=$pdo->prepare("SELECT r.id_reminder,r.id_category,c.name AS category,r.name,r.main_note,r.small_note,r.deadline,r.status,r.created_at FROM reminders r JOIN categories c ON c.id_category=r.id_category AND c.id_user=r.id_user WHERE r.id_user=? AND r.status='active' ORDER BY r.deadline"); $q->execute([$uid]); $rows=$q->fetchAll();
        foreach($rows as &$r){$r['main_note']=note_decrypt($r['main_note']);$r['small_note']=note_decrypt($r['small_note']);} unset($r);
        $s=$pdo->prepare('SELECT important_days FROM user_settings WHERE id_user=?');$s->execute([$uid]);$days=(int)$s->fetchColumn();
        $important=array_values(array_filter($rows,function($r)use($days){$left=(strtotime($r['deadline'].' UTC')-time())/86400;return $left<=$days;}));
        json_response(['reminders'=>$rows,'important'=>$important,'important_days'=>$days]);
    }
    if ($action === 'reminders' && $method === 'POST') {
        require_csrf(); $b=request_json(); $name=trim((string)($b['name']??'')); $cat=(int)($b['id_category']??0); $deadline=(string)($b['deadline']??'');
        if($name===''||mb_strlen($name)>120||!strtotime($deadline)) json_response(['error'=>'A valid name and deadline are required'],422);
        $c=$pdo->prepare('SELECT id_category FROM categories WHERE id_user=? AND id_category=?');$c->execute([$uid,$cat]);if(!$c->fetch())json_response(['error'=>'This category does not belong to your account'],422);
        $q=$pdo->prepare('INSERT INTO reminders(id_user,id_category,name,main_note,small_note,deadline) VALUES(?,?,?,?,?,?)');
        $q->execute([$uid,$cat,$name,note_encrypt($b['main_note']??null),note_encrypt($b['small_note']??null),date('Y-m-d H:i:s',strtotime($deadline))]); json_response(['ok'=>true,'id_reminder'=>(int)$pdo->lastInsertId()],201);
    }
    if ($action === 'reminders' && in_array($method,['PATCH','DELETE'],true)) {
        require_csrf();$b=request_json();$id=(int)($b['id_reminder']??$_GET['id']??0);
        if($method==='DELETE'){$q=$pdo->prepare("UPDATE reminders SET status='deleted' WHERE id_user=? AND id_reminder=? AND status='active'");$q->execute([$uid,$id]);if(!$q->rowCount())json_response(['error'=>'Reminder not found'],404);json_response(['ok'=>true]);}
        $q=$pdo->prepare('SELECT id_reminder FROM reminders WHERE id_user=? AND id_reminder=? AND status=\'active\'');$q->execute([$uid,$id]);if(!$q->fetch())json_response(['error'=>'Reminder not found'],404);
        if(isset($b['action'])&&$b['action']==='done'){$q=$pdo->prepare("UPDATE reminders SET status='done',completed_at=UTC_TIMESTAMP() WHERE id_user=? AND id_reminder=?");$q->execute([$uid,$id]);json_response(['ok'=>true]);}
        if(isset($b['action'])&&$b['action']==='extend'){$d=(string)($b['deadline']??'');if(!strtotime($d)||strtotime($d)<=time())json_response(['error'=>'The new deadline must be in the future'],422);$q=$pdo->prepare('UPDATE reminders SET deadline=? WHERE id_user=? AND id_reminder=?');$q->execute([date('Y-m-d H:i:s',strtotime($d)),$uid,$id]);json_response(['ok'=>true]);}
        $cat=(int)($b['id_category']??0);$c=$pdo->prepare('SELECT id_category FROM categories WHERE id_user=? AND id_category=?');$c->execute([$uid,$cat]);if(!$c->fetch())json_response(['error'=>'This category does not belong to your account'],422);
        $q=$pdo->prepare('UPDATE reminders SET id_category=?,name=?,main_note=?,small_note=?,deadline=? WHERE id_user=? AND id_reminder=?');$q->execute([$cat,trim((string)$b['name']),note_encrypt($b['main_note']??null),note_encrypt($b['small_note']??null),date('Y-m-d H:i:s',strtotime((string)$b['deadline'])),$uid,$id]);json_response(['ok'=>true]);
    }
    json_response(['error'=>'Endpoint not found'],404);
} catch (Throwable $e) {
    if ($pdo->inTransaction()) $pdo->rollBack();
    error_log((string)$e);
    json_response(['error'=>'Server error'],500);
}

